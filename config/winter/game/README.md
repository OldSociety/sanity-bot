# Editable Winter game settings

| File | What to edit |
|---|---|
| [balance.json](balance.json) | Snowman HP/damage, growth modifiers, Shop snow-equivalent prices, conversion rates, generation, accuracy and combat cadence |
| [emporium.json](emporium.json) | Button prices and clothing/Fire Flower effects |
| [snowman-4.json](snowman-4.json) | S3 victories required for S4; S4's price belongs in `balance.json` |
| [settings.json](settings.json) | Development server, enable flag, processing sizes and diagnostic entry/stop choices |
| [campaign.json](campaign.json) | Authoritative S5–S10 stats/prices, Diamond/Necro trades, late coats, Yellow/Diamond/Necro recipes, four character trials and supply budgets |

`workerIntervalMs` is a retained historical setting; the current worker uses its existing three-second loop. Do not use that field to tune attack speed. Actual combat cadence belongs in `balance.json`.

Shop prices in `balance.json` use **snow equivalents**. The game converts these at `diamondSnowCost` for diamond purchases. With the current 1,000-snow conversion, S3's `3000000` means 3,000 diamonds and S4's `8000000` means 8,000 diamonds. Edit that single price, not a copied button label.

Spicy and Ice ammunition spend snow directly: `redSnowCost` (currently 1,000) and `iceSnowCost` (currently 2,000). Equipment and recipe unlocks still spend diamonds. The Shop offers quantities; an exhausted ammunition control on Throw buys Max and equips it without resetting the fight. Fire needs five Spicy per attack.

`snowmen` rows hold each tier's base values. `statPercent` scales the complete grown HP/damage total. S2's opening fields apply before that percentage. Do not confuse completed victories with player defeats.

The `version` field is an existing saved-state identifier. Old save compatibility is handled in `services/winter/game/game.js`; do not rename old identifiers or erase upgrade histories to make a changed save load.

Balance edits are safe to explore in a fresh diagnostic run after a development reload; old runs stay available for review. Existing player saves use strict compatibility checks, so a changed balance may need an explicit save upgrade before those profiles can continue. That safety check has not been loosened by this cleanup. Do not reset everyone's progress or remove the check to try a number.

The active runtime does not use every experimental field in `balance.json`. Its S5 placeholder, null Yellow/Fire candidates and historical Emporium sequence are superseded by `campaign.json` and `emporium.json`; `game.js` exports the resolved S1–S10 list. Do not edit historical placeholders to tune the campaign. Fire Flower remains in `emporium.json`; its explicit Fire choice matches `campaign.json`.

Legacy Shop equipment, S3/S4 and Ice unlock still use diamonds. All new Expedition trades and late recipe unlocks spend ordinary snow directly; all ammunition purchases spend snow and any displayed Yellow/Soul ingredients. Avoid converting all savings into diamonds when saving for Expedition.

Training now costs each chosen stat's next level. Endurance opens at STR25, SPC at STR25/ACC25/DEF25. Core formulas retain 0.5% incoming reduction/DEF and use 1% special damage/SPC, both capped at100 levels. Existing verified global-price overpayment can be refunded once from a complete receipt chain; missing history is never guessed.

Use a new output directory for `node scripts/winter/campaign-study.js <directory> 50`. The study freezes its engine/configuration and player policy and never opens a live database. `--resume` only continues an unchanged frozen model and retains completed cohorts.
