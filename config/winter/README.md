# Winter configuration

The development source now selects the idle game. Edit [game/](game/README.md) for its rules and [game/campaign.json](game/campaign.json) for S5–S10, four character trials, late shovels and ammunition.
[snowball-fight.json](snowball-fight.json) retains the paused alternative's settings with `enabled: false`; its collection, PvP and daily currencies do not enter the idle economy.

| Folder | Purpose |
|---|---|
| [game/](game/README.md) | Current editable development game settings |
| [testing/](testing/) | Diagnostic starting-state fixtures; not free resources for ordinary players |
| [studies/](studies/) | Inputs for offline experiments |
| [legacy/](legacy/) | Older runtime rules retained for production compatibility |

Historical dated reports and source snapshots retain their own settings and results.

Player databases stay at `config/dev.sqlite` and `config/prod.sqlite`. Backups stay at `config/backups/`. No databases or credentials were moved.
