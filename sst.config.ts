/// <reference path="./.sst/platform/config.d.ts" />

/**
 * Infrastructure for Business Directory Toolkit.
 *
 * Region is us-east-1 — see docs/adr/0003-deploy-region.md. Serving Dubai from
 * Virginia is ~250ms, so CloudFront doing the caching is load-bearing here, not
 * a nicety.
 */
export default $config({
  app(input) {
    return {
      name: "directory-from-scratch",
      // Production keeps its data if the stack is torn down; dev does not.
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: input?.stage === "production",
      home: "aws",
      providers: {
        aws: { region: "us-east-1" },
      },
    };
  },

  async run() {
    // Lambda's Node 24 runtime. nodejs20.x reached end of support on
    // 30 Apr 2026 and must not be used. If SST's type union has not caught up
    // with nodejs24.x, nodejs22.x is supported until Apr 2027.
    $transform(sst.aws.Function, (args) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64"; // cheaper per GB-second than x86
      args.nodejs ??= { install: ["libphonenumber-js"] };

      /**
       * Every Lambda log group keeps 30 days, because the privacy policy says
       * visitor logs are kept for 30 days and this line is what makes that true.
       *
       * Assigned, not `??=`: the Nextjs component builds its image optimiser
       * with `logging: { retention: "3 days" }` already set, and this global
       * transform runs on those populated args. Its server, ISR revalidator
       * and revalidation seeder are sst.aws.Function too, so this one place
       * covers every function in the stack, including the crawl queue's
       * subscriber. Before this, nobody had chosen a number: SST's default
       * happened to be 1 month, and the image optimiser's 3 days. A function
       * that opts out of logging entirely (`false`) stays opted out. One that
       * names its own `logGroup` is left alone too, because SST refuses
       * `retention` and `logGroup` together. That group's retention is set
       * wherever it is created, and it must also be 30 days.
       */
      args.logging = $output(args.logging).apply((logging) =>
        logging === false || logging?.logGroup
          ? logging
          : { ...logging, retention: "1 month" as const },
      );
    });

    // Credentials live in SSM Parameter Store, never in the repo or in CI logs.
    //   npx sst secret set SearchApiKey    "..."
    //   npx sst secret set AnthropicApiKey "..."
    const searchApiKey = new sst.Secret("SearchApiKey");
    const anthropicApiKey = new sst.Secret("AnthropicApiKey");
    /**
     * Maps Embed API key for the click-to-load map on business pages.
     *
     * Optional, so it has an empty placeholder: an SST secret with no value
     * and no placeholder fails the deploy, and a fork without a Maps key must
     * still ship. PlaceMap treats the empty string as "no map".
     *
     * Not a secret in the usual sense: NEXT_PUBLIC_ inlines it into the page's
     * JavaScript at `next build`, and every visitor can read it from the
     * iframe URL. Its protection is the HTTP-referrer and API restriction set
     * on the key in Google Cloud, not SSM. It lives here so it stays out of
     * the repo and is set per stage like the others.
     *   npx sst secret set GoogleMapsEmbedKey "..." --stage dev
     */
    const mapsEmbedKey = new sst.Secret("GoogleMapsEmbedKey", "");

    /**
     * Every raw engine response, archived before it is parsed. This is the
     * single biggest cost lever in the project: normalisation, taxonomy and
     * loading can all be re-run from here without re-spending API credits.
     */
    const rawArchive = new sst.aws.Bucket("RawArchive");

    /**
     * Single-table design.
     *
     *   Business    PK BIZ#{placeId}   SK A#META
     *   Typeahead   PK PFX#{prefix}    SK {invReviews}#{placeId}
     *
     * Both global indexes are sparse on purpose: a listing with no phone never
     * enters PhoneIndex, and an unmapped business never enters BrowseIndex,
     * because it has no page to appear on.
     */
    const table = new sst.aws.Dynamo("Directory", {
      fields: {
        PK: "string",
        SK: "string",
        GSI1PK: "string", // PH#{e164}          — reverse phone lookup
        GSI1SK: "string",
        GSI2PK: "string", // CAT#{l2}#AREA#{area} — SEO browse pages; CAT#{l2}#SERVICE-AREA for businesses with no premises (ADR 0018)
        GSI2SK: "string", // inverted review count, so popular sorts first
      },
      primaryIndex: { hashKey: "PK", rangeKey: "SK" },
      globalIndexes: {
        PhoneIndex: { hashKey: "GSI1PK", rangeKey: "GSI1SK" },
        BrowseIndex: { hashKey: "GSI2PK", rangeKey: "GSI2SK" },
      },
    });

    /**
     * Crawl jobs, one message per (tile, category, page).
     *
     * Concurrency is capped to stay inside SearchApi's rate limit — an
     * unbounded fan-out would burn credits into 429s. Failures land in the DLQ
     * rather than disappearing: a silently incomplete dataset is the worst
     * outcome, because nothing looks wrong.
     */
    const crawlDlq = new sst.aws.Queue("CrawlDlq");
    const crawlQueue = new sst.aws.Queue("CrawlQueue", {
      dlq: { queue: crawlDlq.arn, retry: 3 },
      visibilityTimeout: "5 minutes",
    });

    crawlQueue.subscribe(
      {
        handler: "packages/pipeline/src/handlers/fetch.handler",
        link: [searchApiKey, rawArchive, crawlQueue],
        timeout: "2 minutes",
        environment: { RAW_BUCKET: rawArchive.name },
      },
      {
        batch: { size: 1 },
        transform: {
          eventSourceMapping: { scalingConfig: { maximumConcurrency: 5 } },
        },
      },
    );

    /** Stage 3 — distinct categories to taxonomy, via the Claude Batch API. */
    const classifier = new sst.aws.Function("Classifier", {
      handler: "packages/pipeline/src/handlers/classify.handler",
      link: [anthropicApiKey, rawArchive, table],
      timeout: "15 minutes",
      memory: "1 GB",
      environment: { RAW_BUCKET: rawArchive.name },
    });

    // Imported inside run(), as SST requires for anything beyond its own types.
    const { EDGE_BLOCK_INJECTION } =
      await import("./packages/web/lib/edge-block");

    /**
     * The block list was read off the reference deployment's own access logs,
     * so it applies there by default and nowhere else: a fork for another city
     * must not 403 a cloud provider's visitors on a rule it never chose.
     * DIRECTORY_EDGE_BLOCK=on|off overrides it either way.
     */
    const edgeBlock = process.env.DIRECTORY_EDGE_BLOCK
      ? process.env.DIRECTORY_EDGE_BLOCK === "on"
      : $app.stage === "production" && !process.env.DIRECTORY_SITE_URL;

    /**
     * The site. Server Components read DynamoDB directly — there is no API
     * service in between, because a second cold start would land straight in
     * the latency numbers Milestone 2 publishes.
     */
    const web = new sst.aws.Nextjs("Web", {
      path: "packages/web",
      /**
       * Scrapers are turned away at the edge, before the server Lambda, the
       * revalidation queue or the cache bucket see them. Who and why is in
       * packages/web/lib/edge-block.ts and ADR 0017.
       */
      ...(edgeBlock && {
        edge: { viewerRequest: { injection: EDGE_BLOCK_INJECTION } },
      }),
      /**
       * Pages are cached for a year with no timed revalidation (ADR 0017), so
       * the deploy's invalidation is the only thing that takes a removed
       * business off the edge. SST defaults to not waiting for it; waiting
       * makes a stalled invalidation fail the deploy instead of passing it
       * silently while TAKEDOWN.md's promise quietly lapses.
       */
      invalidation: { paths: "all", wait: true },
      /**
       * A custom domain only when DIRECTORY_DOMAIN names one (e.g.
       * "directory.example.com", whose parent must be a Route 53 zone in the
       * account). Non-production stages get "<stage>.<domain>". Unset, the
       * site is served on its CloudFront URL: no deployment's domain lives in
       * the repository (ADR 0005).
       */
      ...(process.env.DIRECTORY_DOMAIN?.trim()
        ? {
            domain: {
              name:
                $app.stage === "production"
                  ? process.env.DIRECTORY_DOMAIN.trim()
                  : `${$app.stage}.${process.env.DIRECTORY_DOMAIN.trim()}`,
              dns: sst.aws.dns(),
            },
          }
        : {}),
      link: [table],
      /**
       * Deployment identity, forwarded so the Lambda agrees with the build.
       *
       * packages/web/lib/site.ts reads these at module scope. During `next
       * build` that resolves from the shell, so prerendered pages bake in the
       * right values — but an ISR revalidation runs in the Lambda, which had no
       * copy of them and silently fell back to the reference deployment's
       * identity. A fork would have seen its own name on a freshly built page
       * and this one's after the first revalidation, which is worse than an
       * extension point that plainly does not work.
       *
       * Spread conditionally: SST wants strings, and an explicit `undefined`
       * would be forwarded as the literal "undefined" rather than left unset.
       */
      environment: {
        // Passed as environment, not `link`: the browser needs it, and a
        // linked resource is readable only server-side through the SDK.
        NEXT_PUBLIC_MAPS_EMBED_KEY: mapsEmbedKey.value,
        ...(process.env.DIRECTORY_CITY && {
          DIRECTORY_CITY: process.env.DIRECTORY_CITY,
        }),
        ...(process.env.DIRECTORY_SITE_URL && {
          DIRECTORY_SITE_URL: process.env.DIRECTORY_SITE_URL,
        }),
        ...(process.env.DIRECTORY_SITE_NAME && {
          DIRECTORY_SITE_NAME: process.env.DIRECTORY_SITE_NAME,
        }),
        ...(process.env.DIRECTORY_REPO_URL && {
          DIRECTORY_REPO_URL: process.env.DIRECTORY_REPO_URL,
        }),
        ...(process.env.DIRECTORY_AUTHOR_NAME && {
          DIRECTORY_AUTHOR_NAME: process.env.DIRECTORY_AUTHOR_NAME,
        }),
        ...(process.env.DIRECTORY_AUTHOR_URL && {
          DIRECTORY_AUTHOR_URL: process.env.DIRECTORY_AUTHOR_URL,
        }),
      },
    });

    /**
     * CloudFront access logs: standard logging (v2), delivered to a bucket
     * that deletes every object 30 days after it lands. The privacy policy
     * promises 30 days, and this lifecycle rule is the enforcement.
     *
     * Logging was first switched on by hand in the console on 2026-12-12 to
     * attribute the traffic ADR 0017 is about, with no retention chosen. It
     * is in code so the 30 days cannot drift away from the policy text.
     * CloudFront allows one delivery source per distribution, so the console
     * delivery must be deleted before this deploys (docs/deployment.md).
     *
     * Same default as the edge block: on for the reference production
     * deployment, off for a fork, which must not start collecting visitor
     * addresses its own privacy policy never mentions.
     * DIRECTORY_ACCESS_LOGS=on|off overrides it either way.
     *
     * The SST components expose no logging option for this, so the three
     * CloudWatch Logs delivery resources are declared directly.
     */
    const accessLogsOn = process.env.DIRECTORY_ACCESS_LOGS
      ? process.env.DIRECTORY_ACCESS_LOGS === "on"
      : $app.stage === "production" && !process.env.DIRECTORY_SITE_URL;
    // Absent under `sst dev`, which deploys no distribution to log.
    const cdn = web.nodes.cdn;
    let accessLogBucket: sst.aws.Bucket | undefined;
    if (accessLogsOn && cdn) {
      const account = aws.getCallerIdentityOutput().accountId;
      accessLogBucket = new sst.aws.Bucket("AccessLogs", {
        // Not versioned on purpose: an expired object must actually be gone,
        // not kept as a noncurrent version that outlives the 30 days.
        lifecycle: [
          { id: "expire-visitor-logs-30-days", expiresIn: "30 days" },
        ],
        transform: {
          /**
           * `removal: "retain"` keeps a production bucket when it leaves the
           * config, but not its lifecycle configuration. Without this,
           * switching logging off would leave a bucket of visitor addresses
           * that never expires. Retained, the rule keeps emptying it.
           */
          lifecycle: (_args, opts) => {
            opts.retainOnDelete = true;
          },
        },
        /**
         * Declared here rather than left to AWS. Enabling delivery appends
         * this statement to the bucket policy automatically, but SST owns
         * that policy and the next deploy would write it back without it.
         * Copied from the CloudWatch Logs V2 S3 page, conditions included,
         * so only this account's delivery sources can write.
         */
        policy: [
          {
            principals: [
              { type: "service", identifiers: ["delivery.logs.amazonaws.com"] },
            ],
            actions: ["s3:PutObject"],
            paths: [$interpolate`AWSLogs/${account}/*`],
            conditions: [
              {
                test: "StringEquals",
                variable: "s3:x-amz-acl",
                values: ["bucket-owner-full-control"],
              },
              {
                test: "StringEquals",
                variable: "aws:SourceAccount",
                values: [account],
              },
              {
                test: "ArnLike",
                variable: "aws:SourceArn",
                values: [
                  $interpolate`arn:aws:logs:us-east-1:${account}:delivery-source:*`,
                ],
              },
            ],
          },
        ],
      });

      // Names are account-wide, so they carry the app and the stage.
      const source = new aws.cloudwatch.LogDeliverySource("AccessLogSource", {
        name: `${$app.name}-${$app.stage}-cf-access`,
        logType: "ACCESS_LOGS",
        resourceArn: cdn.nodes.distribution.arn,
      });
      const destination = new aws.cloudwatch.LogDeliveryDestination(
        "AccessLogDestination",
        {
          name: `${$app.name}-${$app.stage}-cf-access`,
          // The bucket's arn resolves only after its policy exists, so the
          // delivery below cannot be created before it is allowed to write.
          deliveryDestinationConfiguration: {
            destinationResourceArn: accessLogBucket.arn,
          },
        },
      );
      new aws.cloudwatch.LogDelivery("AccessLogDelivery", {
        deliverySourceName: source.name,
        deliveryDestinationArn: destination.arn,
      });
    }

    return {
      site: web.url,
      table: table.name,
      rawArchive: rawArchive.name,
      crawlQueue: crawlQueue.url,
      classifier: classifier.name,
      ...(accessLogBucket && { accessLogs: accessLogBucket.name }),
    };
  },
});
