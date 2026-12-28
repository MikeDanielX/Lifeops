# LifeOps

A local-first Chrome extension (Manifest V3) that works as a personal dashboard: goals, job applications, finances and GitHub activity, with one shared alert bell.

No server, no account, no analytics, no build step.

> The user interface is currently in Spanish.

## Features

**Goals**
- Four types: done/not done, numeric, habit, and linked to a metric.
- Linked goals update themselves from your jobs, finance and GitHub data.
- Progress, status and projected completion date.

**Job applications**
- Kanban board with drag and drop, plus a table view with CSV export.
- "Save this job" button in the popup that reads the posting on the current page (JSON-LD, with a generic fallback). Duplicates are detected by URL.
- Status history, interviews, contacts, funnel and response-rate metrics.

**Finances**
- Manual entries or bank CSV import, with saved bank profiles, duplicate detection and undo.
- Auto-categorization rules.
- Monthly summary, charts and budgets.

**GitHub**
- Repository activity, stale repos, open PRs and issues, latest CI run.
- Contribution heatmap and streaks.
- Manual state and "next step" note per repo.

**Alerts**
- Badge on the extension icon and a bell in the app, for follow-ups, budgets, failing CI, expiring tokens and more.
- Dismiss or snooze any alert.

## Installation

Requires Chrome 116 or later.

1. Clone the repository:
   ```bash
   git clone https://github.com/MikeDanielX/Lifeops.git
   ```
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the cloned folder.
4. Pin the LifeOps icon to the toolbar.

To try it with sample data, go to **Ajustes** (Settings), choose to import a backup and select `tests/fixtures/backup-example.json`. Do this on an empty install.

## GitHub token (optional)

The GitHub module needs a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Grant **read-only** access to these repository permissions:

- Metadata
- Contents
- Issues
- Pull requests
- Actions

Paste it in **Ajustes → GitHub**. The rest of the app works without it.

## Privacy and security

- All data stays in `chrome.storage.local`. The only external requests go to `api.github.com`.
- The GitHub token is stored **unencrypted** in your Chrome profile. Use a read-only token with an expiration date.
- The token is never included in backup exports. Exports do contain your financial and job data, so keep them private.
- Job capture runs only when you click, using `activeTab`. There is no broad site access.
- External data is never rendered as HTML.

## Development

Vanilla JavaScript with ES modules. Edit the code, then reload the extension.

```bash
npm test   # requires Node.js 18+, no dependencies to install
```

```
app/          Dashboard page
popup/        Toolbar popup
src/core/     Storage, migrations, alerts, backup, shared UI
src/modules/  goals, jobs, finance, github, settings
src/background.js   Service worker: refresh, sync, badge
tests/        Unit tests and fake CSV fixtures
vendor/       Chart.js and Papa Parse (bundled; MV3 forbids remote code)
```

Files named `*.logic.js` use no `chrome.*` APIs and no DOM, so they can be tested in Node.

## Roadmap

- [x] Goals, jobs, finances, GitHub and alerts
- [ ] Site-specific capture for LinkedIn and Indeed
- [ ] Chrome notifications, context menu and keyboard shortcut
- [ ] Subscription and internal transfer detection
- [ ] Quick expense from the popup and a command bar
- [ ] Gmail integration to suggest application status changes
