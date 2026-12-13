# Deployment

What the SST stack deploys, how the dataset reaches CI and the Lambda, and the one-time setup per AWS account.

## Architecture and deployment

```mermaid
flowchart TD
  visitor(["Visitor"])

  subgraph serving["Serving — what a visitor hits today"]
    cf["CloudFront + Route 53<br/>directory.example.com"]
    web["Next.js server function via OpenNext<br/>nodejs24.x on arm64, us-east-1"]
    typeahead["/api/typeahead — same function,<br/>cached at the edge for 24 hours"]
    bundled[("businesses.json, bundled INSIDE the Lambda.<br/>Milestone 1 stopgap: the web package<br/>has no DynamoDB client at all.")]
  end

  subgraph batch["Crawling — the deployed batch path"]
    queue["SQS CrawlQueue<br/>one message per tile, category and page<br/>max concurrency 5, to stay inside the rate limit"]
    fetchfn["Fetch Lambda"]
    engine(["SearchApi google_maps engine"])
    dlq["CrawlDlq — 3 attempts, then here.<br/>A silently incomplete dataset is the worst outcome."]
    s3[("S3 RawArchive<br/>every response, written before parsing")]
    classifier["Classifier Lambda<br/>Claude Haiku 4.5, distinct categories only"]
  end

  loadcli["pnpm load --yes, run from a laptop"]
  ddb[("DynamoDB Directory, single table.<br/>PhoneIndex and BrowseIndex, both sparse.<br/>Written, but not yet read by the site.")]

  visitor --> cf
  cf --> web
  cf --> typeahead
  web --> bundled
  queue --> fetchfn
  fetchfn -->|"1 credit per request"| engine
  fetchfn --> s3
  fetchfn -->|"next page, only when it earns one"| queue
  queue -.->|"after 3 attempts"| dlq
  s3 --> classifier
  classifier -->|"merged taxonomy map, back to S3"| s3
  s3 --> loadcli
  loadcli --> ddb
  ddb -.->|"Milestone 2: the site reads this instead"| web
```

**Milestone 1 serves the site from a JSON snapshot bundled into the Lambda at
build time.** [`scripts/bundle-data.mjs`](../packages/web/scripts/bundle-data.mjs)
copies the crawl output into `packages/web/.data` at `predev` and `prebuild`, and
`outputFileTracingIncludes` in
[`next.config.ts`](../packages/web/next.config.ts) traces it into the server
function. Every lookup is a linear scan of 14,981 records, held in memory per
container.

The DynamoDB single-table design **is** provisioned and loaded — `pnpm load
--yes` writes the canonical `BIZ#` items, the sparse `PhoneIndex` and
`BrowseIndex`, and one `PFX#` typeahead item per 2–4 character title prefix — but
**nothing reads it yet.** Milestone 2 swaps the backend behind index-shaped
signatures in [`lib/data.ts`](../packages/web/lib/data.ts) that already name the
index waiting for each one, so it is a client swap rather than a page rewrite.
That stopgap, its cost, and the two other places in this repo that still claim
otherwise are all written down in
[ADR 0009](./adr/0009-bundle-the-dataset-into-the-lambda.md).

**There is deliberately no separate API service.** Inserting API Gateway would
add a second cold start straight into the latency numbers Milestone 2 exists to
publish, and `us-east-1` already spends ~250 ms of distance on a Dubai audience
([ADR 0003](./adr/0003-deploy-region.md)).

```bash
npx sst secret set SearchApiKey    <value> --stage dev   # only for cloud crawls
npx sst secret set AnthropicApiKey <value> --stage dev   # only for cloud classify
npx sst deploy --stage dev
```

**The business-page map is optional, and an owner step.** Without a key the
page renders no map and nothing else changes. To turn it on:

1. In Google Cloud, enable the **Maps Embed API** and create an API key.
2. Restrict it twice: an **HTTP referrer** restriction to the site's origins
   (`https://dev.directory.example.com/*`, the production domain, and
   `http://localhost:3000/*` if you want it locally), and an **API**
   restriction to the Maps Embed API alone. The key is public by design — it
   is in every map's iframe URL — so these restrictions are its only
   protection.
3. `npx sst secret set GoogleMapsEmbedKey <key> --stage dev`
4. `npx sst deploy --stage dev`. The key reaches the page as
   `NEXT_PUBLIC_MAPS_EMBED_KEY`, which Next inlines at `next build`, so
   setting the secret changes nothing until the next deploy rebuilds the site.

`production` is protected and retains its data on removal; every other stage is
`removal: "remove"`. The GitHub deploy workflow is `workflow_dispatch`-only,
runs typecheck + lint + test first, and assumes its AWS role via OIDC, so no
long-lived key exists anywhere.

**Main-only is enforced by the GitHub environment, not by the trust policy.**
An earlier version of this file said the opposite — that IAM scoped `sub` to
`refs/heads/main` and `deploy.yml` needed no ref guard. That is wrong, and
wrong in a way that would have failed the first real deploy: the job declares
`environment: ${{ inputs.stage }}`, and GitHub swaps the OIDC subject to
`repo:OWNER/REPO:environment:NAME` whenever a job uses an environment. A trust
policy matching only the `ref:` form would never match at all.

So the control lives in two places, and both are load-bearing:

- **IAM** scopes the role to this repository — `environment:production`,
  `environment:dev`, and `ref:refs/heads/main`. No other repository can assume
  it, which is the property that matters most.
- **The `production` and `dev` environments** each carry a deployment-branch
  policy allowing only `main`, plus a required reviewer on `production`. That
  is what makes it main-only, and what puts a human in front of a live deploy.

#### Getting the dataset to CI

`data/out/` is git-ignored ([ADR 0002](./adr/0002-do-not-redistribute-the-dataset.md))
and required at build time ([ADR 0009](./adr/0009-bundle-the-dataset-into-the-lambda.md)),
so a fresh checkout has the requirement and not the file. It travels through a
private, versioned S3 bucket instead —
[ADR 0015](./adr/0015-ship-the-dataset-to-ci-through-private-s3.md):

```bash
pnpm dataset:push   # after pnpm load, from a machine that has the data
pnpm dataset:pull   # what deploy.yml runs, with its OIDC session
```

Both read `DATASET_S3_URI`. Nothing links `pnpm load` to `pnpm dataset:push`, so
**CI will happily deploy a stale dataset forever and every run will look green**
— that cost is in ADR 0015's Bad list rather than hidden here.

#### One-time setup per AWS account

Deploying through the workflow needs two repository variables. The
configuration check at the top of the job fails naming whichever is missing,
before anything billable runs.

```bash
gh variable set DATASET_S3_URI      --body "s3://<bucket>/<city>"
gh variable set AWS_DEPLOY_ROLE_ARN --body "arn:aws:iam::<account>:role/<role>"
```

The role must trust **only this repository**, or any repository on GitHub can
assume it:

```jsonc
"StringLike": {
  "token.actions.githubusercontent.com:sub":
    "repo:pooyagolchian/business-directory-toolkit:ref:refs/heads/main"
}
```

Both variables are set for this repository, and
`github-actions-directory-from-scratch` is the role they point at. If you are
forking, the sentence above is the whole setup — until that role exists, deploys
fall back to somebody's shell, which is exactly what the workflow exists to
avoid.

### Visitor data: kept for 30 days

The privacy policy says visitor logs are kept for 30 days. This section lists
what makes that true, what the stack cannot enforce on its own, and the owner
steps that close the gap. Until every step under "Owner steps" is done, the
sentence is not yet true for production.

**What `sst.config.ts` enforces:**

| Where visitor data lands                                                                               | Retention              | How                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| Lambda log groups: Next.js server, image optimiser, ISR revalidator, seeder, crawl fetcher, classifier | 30 days                | The global `$transform(sst.aws.Function)` sets `logging.retention: "1 month"` on every function            |
| CloudFront access logs (standard logging v2): visitor IP, user agent, URL, referrer                    | 30 days after delivery | The `AccessLogs` bucket's lifecycle rule `expire-visitor-logs-30-days`. Unversioned, public access blocked |

Access logging is on by default only for the reference production deployment,
the same default as the edge block. `DIRECTORY_ACCESS_LOGS=off` at deploy time
turns it off, and `DIRECTORY_ACCESS_LOGS=on` turns it on for any stage.

Both expiries run asynchronously. CloudWatch Logs can take up to about three
days past the retention period to delete events. S3 lifecycle deletion runs
roughly daily after an object becomes eligible. "30 days" means
"eligible for deletion at 30 days", so the policy should not promise
deletion to the hour.

#### Owner steps, once, before the first deploy that carries this

These steps run against the live account. Only the owner should run them,
nothing in CI runs them, and the commands below have not been run. All of them
are in `us-east-1`.

**1. Remove the console-created logging delivery from the production
distribution.** It was switched on by hand on 2026-12-12 to take the sample in
[ADR 0017](./adr/0017-block-scrapers-at-the-edge-and-stop-timed-revalidation.md).
CloudFront allows **one delivery source per distribution**, so the stack's
`AccessLogSource` fails with "This ResourceId has already been used in another
Delivery Source" until the console one is gone. A `dev` deploy will not show
this. Only production has the conflict.

```bash
aws logs describe-deliveries            --region us-east-1
aws logs describe-delivery-sources      --region us-east-1
aws logs describe-delivery-destinations --region us-east-1
# Find the entries whose source resourceArns contain the production
# distribution, then delete them in this order:
aws logs delete-delivery             --region us-east-1 --id   <delivery-id>
aws logs delete-delivery-destination --region us-east-1 --name <destination-name>
aws logs delete-delivery-source      --region us-east-1 --name <source-name>
```

You can do the same in the console under CloudFront, then the distribution, then
**Logging**, then select the destination, then **Manage**, then **Delete**. The
console removes only the delivery and the destination. The delivery source
still needs the last CLI line.

Check that legacy logging is not on as well. It should print `false`:

```bash
aws cloudfront get-distribution-config --id <distribution-id> \
  --query 'DistributionConfig.Logging.Enabled'
```

**2. Expire what the console bucket already holds.** The sample's logs, with
visitor IP addresses, sit in whatever bucket the console was pointed at, with
no retention. Look up its name from the destination's
`destinationResourceArn` in step 1. Read its lifecycle configuration first,
because `put-bucket-lifecycle-configuration` **replaces** the whole
configuration and does not merge into it:

```bash
aws s3api get-bucket-lifecycle-configuration --bucket <console-log-bucket>
aws s3api put-bucket-lifecycle-configuration --bucket <console-log-bucket> \
  --lifecycle-configuration '{"Rules":[{"ID":"expire-visitor-logs-30-days","Status":"Enabled","Filter":{},"Expiration":{"Days":30},"NoncurrentVersionExpiration":{"NoncurrentDays":1}}]}'
```

The rule also applies to objects already in the bucket, so the 2026-12-12
sample becomes eligible for deletion on 2027-01-11. Once the bucket is empty
and nothing writes to it, the owner can delete the bucket in the console.
Deleting the objects straight away is also an option. Any copy of the sample
downloaded for the ADR 0017 analysis is visitor data too. It falls under the
same 30 days and has to be deleted by hand.

**3. Confirm the deploy role can create the delivery.** SST now declares
`aws.cloudwatch.LogDeliverySource`, `LogDeliveryDestination` and
`LogDelivery`. A role without broad permissions needs the actions on the
CloudWatch Logs V2 S3 page:
`logs:PutDeliverySource`, `logs:PutDeliveryDestination`,
`logs:CreateDelivery`, their `Get`, `Delete` and `Describe` counterparts,
`logs:UpdateDeliveryConfiguration`, and `s3:GetBucketPolicy` and
`s3:PutBucketPolicy` on the log bucket. CloudFront may also require
`cloudfront:AllowVendedLogDeliveryForResource` on the distribution. That
action was not confirmed in the pages read while writing this, so check it
against IAM if the first deploy is denied.

**4. Expire old versions in the dataset bucket.** See the next subsection.

**To stop collecting access logs instead,** do steps 1 and 2 and deploy with
`DIRECTORY_ACCESS_LOGS=off`. The privacy policy then needs to say that no
access logs are kept, rather than that they are kept for 30 days.

Switching it off on production does not delete the `AccessLogs` bucket.
`removal: "retain"` keeps it, and its lifecycle rule is retained as well, so it
empties itself within 30 days. After that the owner can delete the empty bucket
in the console. Nothing in the stack will do it.

#### The dataset bucket keeps every old version

The private dataset bucket from
[ADR 0015](./adr/0015-ship-the-dataset-to-ci-through-private-s3.md) is created
by hand, so it is not in `sst.config.ts`. It is **versioned**, so that a bad
push cannot destroy the last good copy, and it has **no lifecycle rule**.
Every `pnpm dataset:push` turns the previous `businesses.json` into a noncurrent
version that is kept forever.

That breaks the takedown promise. [ADR 0007](./adr/0007-enforce-the-takedown-promise.md)
enforces a takedown by suppressing the `place_id` at `pnpm load`. Pushing the
result replaces the current object, but the version before the takedown still
contains the removed business, can be restored by anyone with access, and never
expires. A suppressed listing must not survive in an old version, so old
versions need an expiry:

```bash
# The bucket is the host part of the repository variable.
gh variable get DATASET_S3_URI    # s3://<dataset-bucket>/<city>

# This replaces the whole configuration, so read it first. If it shows
# existing rules, add them to the JSON below.
aws s3api get-bucket-lifecycle-configuration --bucket <dataset-bucket>

aws s3api put-bucket-lifecycle-configuration --bucket <dataset-bucket> \
  --lifecycle-configuration '{"Rules":[{"ID":"expire-noncurrent-dataset-versions-30-days","Status":"Enabled","Filter":{},"NoncurrentVersionExpiration":{"NoncurrentDays":30},"Expiration":{"ExpiredObjectDeleteMarker":true}}]}'

# Verify the rule, then watch old versions age out.
aws s3api get-bucket-lifecycle-configuration --bucket <dataset-bucket>
aws s3api list-object-versions --bucket <dataset-bucket> --prefix <city>/ \
  --query 'Versions[].[Key,IsLatest,LastModified]' --output table
```

What this does and does not buy:

- **A takedown leaves S3 30 days after the push that follows it.** The clock is
  `NoncurrentDays`, and it starts when a version stops being current. A
  suppression that is loaded and never pushed leaves the removed record in the
  _current_ object, which no lifecycle rule touches. The rule cannot replace
  the push.
- **The rollback window shrinks to 30 days.** ADR 0015 enabled versioning so
  that a bad push could be undone. After this rule, only versions from the
  last 30 days can be restored. That is the trade the takedown promise
  requires.
- `ExpiredObjectDeleteMarker` removes a delete marker once no versions remain
  under it, so a deleted key leaves nothing behind.

#### Other places visitor data could persist

Checked against `sst.config.ts`. Nothing in this list is configured in code.
The owner should confirm each item in the account:

- **CloudWatch log groups SST does not manage.** The query below lists
  every group with no retention set, which means it never expires. Two kinds are
  likely: `/aws/cloudfront/function/*`, created the first time a CloudFront
  Function calls `console.log`, and log groups left behind by functions removed
  from a `removal: retain` production stack. The edge block itself does not
  log.
  `aws logs describe-log-groups --region us-east-1 --query 'logGroups[?!retentionInDays].logGroupName'`
- **CloudFront real-time logs.** None in code. They go to Kinesis, which has
  its own retention.
  `aws cloudfront list-realtime-log-configs`
- **AWS WAF.** None attached. The `Nextjs` component sets no `webAclArn`, and
  ADR 0017 rejected WAF on cost. If one is ever added, its logging is a
  separate retention to set.
  `aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1`
- **S3 server access logging** on any of the stack's buckets: off unless someone
  enabled it.
  `aws s3api get-bucket-logging --bucket <bucket>`
- **CloudTrail.** Management events record the operator's API calls, not
  visitors. S3 or Lambda _data_ events, if an account-level trail enables
  them, record CloudFront's and Lambda's calls. Check that any such trail has
  a retention policy.
- **Third parties.** The click-to-load business-page map is a Google Maps
  iframe. When a visitor loads it, their IP address goes to Google under
  Google's own retention, so the privacy policy has to name it separately.
- **What the Lambda logs contain.** `packages/web` has no `console.*` calls
  outside tests. The server log groups hold Lambda's platform lines and
  whatever OpenNext or Next print on an error, and the 30 days applies to
  whatever is there.

### SEO surface

| Route                                   | What it is                                                                                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/area/[area]/[l2]`                     | The money pages — "Italian restaurants in Marina" is the query shape people type. Demand-first prerendering, capped at 1,000.                                   |
| `/category/[l2]`                        | Every category prerendered. `PAGE_SIZE = 120` rows to the client filter — shipping 1,164 restaurants as JSON is a payload, not a feature.                       |
| `/business/[slug]`                      | `LocalBusiness` JSON-LD. `aggregateRating` is **deliberately omitted**: the rating is Google's, not first-party, and claiming it risks a manual action.         |
| `/search`                               | Excluded three ways — `robots: { index: false }`, disallowed in `robots.ts`, and absent from `sitemap.ts`. Query-string permutations are the crawl-budget sink. |
| `/areas`, `/categories`, `/area/[area]` | The browse hubs — internal linking, so no money page is an orphan. Prerendered, and in the sitemap at 0.8 and 0.7.                                              |
| `/sitemap.xml`                          | Home at 1.0, the `/categories` and `/areas` hubs at 0.8, money pages at 0.9, categories and areas at 0.7, businesses at 0.6.                                    |

The business page's JSON-LD also has **no `telephone`**, and no page, row, feed
or snippet carries a phone number: the number is revealed on a click from an
obfuscated token. The SEO cost is weighed in ADR 0009's 2026-12-13 amendment;
`pnpm --filter @directory/web check:phones` scans a build for regressions.

`MIN_FOR_INDEX = 3` is declared **twice** — once in the area × category page at
[`packages/web/app/area`](../packages/web/app/area) and once in
[`sitemap.ts`](../packages/web/app/sitemap.ts) — and the two must be changed
together, or the sitemap submits URLs that carry a `noindex`.
