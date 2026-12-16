# Gold Ledger

A small single-page tracker for the Central Bank's gold bar selling and buyback prices. It displays the official bar table, calculates an indicative 1g price from the 100g selling price, and keeps one daily snapshot in SQLite.

## Run locally

```sh
npm install
npm start
```

Open http://localhost:3000. The first daily row is created when the updater runs:

```sh
npm run update
```

Set `FETCH_ON_START=true` to refresh from bank whenever the server starts. Set `DATABASE_PATH` to use a different SQLite file.

## Daily schedule

The AWS Lambda function in `aws-lambda/index.mjs` fetches CBU's gold prices and USD rate. Amazon EventBridge Scheduler invokes it daily at 11:00 Asia/Tashkent. Lambda commits each snapshot to `public/data/history.json` through GitHub's Contents API; that push starts the GitHub Pages deployment workflow. Each snapshot uses the collection date in Uzbekistan time and keeps CBU's publication date and time. A repeat run updates that day's row without creating duplicates. If a run fails, the archive records that date as unavailable; when a later run succeeds, it also fills any calendar dates that were entirely missed with unavailable rows instead of leaving invisible gaps.

### Use the Vercel daily recorder

For a Vercel deployment, [`vercel.json`](vercel.json) invokes `/api/refresh` daily at **06:00 UTC (11:00 Uzbekistan time)**. The function fetches CBU, adds or replaces that calendar day's row in `public/data/history.json`, and commits it to GitHub. It is protected from public calls by `CRON_SECRET`.

Before deploying, connect the Vercel project to this GitHub repository and add these **Production** environment variables in **Vercel → Project → Settings → Environment Variables**:

| Key | Value |
| --- | --- |
| `CRON_SECRET` | A long random secret; do not commit it |
| `GITHUB_TOKEN` | Fine-grained GitHub token with Contents read/write access to this repository |
| `GITHUB_OWNER` | `zohids` |
| `GITHUB_REPO` | `gold-tracker` |
| `GITHUB_BRANCH` | `main` |

Deploy after setting the variables. Vercel cron jobs only run on production deployments. Each scheduled commit must trigger a Vercel redeployment through the Git connection so the new `history.json` is published. The live `/api/current` route still provides the newest CBU quote between daily archive runs.

### Set up the AWS updater

1. Push the latest project changes to GitHub. The workflow is now deploy-only; the scheduled CBU fetch runs in AWS.
2. In GitHub, create a **fine-grained personal access token** for `zohids/gold-tracker` with **Contents: Read and write** permission. Keep it private; Lambda uses it to update only the history file.
3. In the AWS Console, choose a region and open **Lambda → Create function → Author from scratch**. Set the name to `gold-tracker-update`, choose **Node.js 22.x**, keep **x86_64**, and create a new role with basic Lambda permissions.
4. In the function's **Code** tab, replace the contents of `index.mjs` with [`aws-lambda/index.mjs`](aws-lambda/index.mjs), then choose **Deploy**.
5. Under **Configuration → General configuration → Edit**, set the timeout to **5 minutes** and memory to **128 MB**. Leave the function outside a VPC; it only needs outbound HTTPS access.
6. Under **Configuration → Environment variables**, add:

   | Key | Value |
   | --- | --- |
   | `GITHUB_TOKEN` | The fine-grained token from step 2 |
   | `GITHUB_OWNER` | `zohids` |
   | `GITHUB_REPO` | `gold-tracker` |
   | `GITHUB_BRANCH` | `main` |

   Lambda encrypts environment variables at rest. Do not put the token in the code or commit it to GitHub.
7. Use **Test** with this event to check CBU and the USD rate without changing history:

   ```json
   { "mode": "check" }
   ```

   Confirm the result reports `"cbuReachable": true` and `"barRows": 5`. If the test times out connecting to CBU, stop here: AWS cannot update the prices from that region either.
8. Run a second Lambda test with an empty event `{}`. It should commit the daily snapshot to GitHub. Confirm that the commit appears and **Actions → Deploy Gold Tracker** succeeds.
9. In the Lambda function, choose **Add trigger → EventBridge Scheduler**. Create a recurring schedule using `cron(0 11 * * ? *)`, set the time zone to **Asia/Tashkent**, turn off the flexible time window, use `{}` as the input, and let AWS create the schedule's execution role. In the schedule's retry policy, set a maximum event age and retry attempts, and configure a dead-letter queue or CloudWatch alarm so a disabled or repeatedly failing schedule is noticed promptly. Save the trigger.
10. After the first scheduled run, check the function's **Monitor → View CloudWatch logs** and the GitHub Actions deployment.

AWS currently includes 1 million Lambda requests and 400,000 GB-seconds per month in the Lambda free tier, and EventBridge Scheduler includes 14 million invocations per month. One run a day is far below those quotas. Free usage is account-wide, so other workloads and ancillary services can affect the bill; set an AWS budget alert before leaving it scheduled.

## Source fields

The history preserves the bank publication date/time and all five weights (5, 10, 20, 50, and 100 grams), with selling price, buyback price for intact packaging, and buyback price for damaged packaging. The CBU page can revise prices during the day; this app takes its daily snapshot at 11:00 Uzbekistan time.

Each saved snapshot also stores the bank USD-to-UZS exchange rate effective on the gold price date (or the nearest previous published rate, for non-business days). The page shows USD equivalents beside every price using that saved rate.

## Publish with GitHub Pages

The repository includes a workflow that deploys the static site to GitHub Pages when `main` changes. AWS handles the daily fetch and history commit.

1. Push the project to the repository's default branch.
2. In GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open **Settings → Actions → General** and ensure Actions are allowed. The Pages workflow only needs read access to the repository.
4. Push this workflow to GitHub, then open **Actions → Deploy Gold Tracker** and select **Run workflow** for the first deployment.
5. After the workflow succeeds, open the site URL shown under **Settings → Pages**.

Each successful Lambda update pushes the changed history file to `main`, which redeploys the site.
