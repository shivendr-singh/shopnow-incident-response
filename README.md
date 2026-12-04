# Task 2: Smart Incident Response Agent (n8n)

An n8n workflow that tells a front desk agent which team should handle a production incident and what to do first. All data is fictional.

**Status:** the workflow JSON and logic tests are built. I installed n8n 2.50.6 and its node packages in a temporary folder using Node 24.23.0, and confirmed the selected Agent, Groq and Google Sheets nodes exist. The n8n CLI import command timed out before it could validate the JSON. It has not yet been imported and run in the n8n UI with Google Sheets and Groq credentials.

## Flow

```text
Manual Trigger -> Incident Input -> Redact Sensitive Text -> Enrich Context
  -> Read Team Directory -> Read Incident History -> Build Context
  -> Prepare Prompt -> Incident Routing Agent -> Check Output -> Route Result
       ok     -> Validate Decision -> Final Summary
       retry  -> back to Prepare Prompt (with the reasons)   [at most 2 retries]
       manual -> Manual Routing Message
```

The agent has a Groq chat model and two Google Sheets tools (Team Directory and Incident History), each with a description that tells the model when to use it.

| Step | What it does |
|---|---|
| Incident Input | The four inputs: `error_summary`, `specific_error`, `users_affected`, `minutes_since_start`. Edit the values here to test. |
| Redact | Masks emails, phone numbers, card-length numbers and key or token-like strings before the agent sees anything. |
| Enrich | Adds `severity_hint` and `urgency` (thresholds below). |
| Agent | Chooses one team, checks past incidents when relevant, and replies with a JSON recommendation. |
| Check Output | Three checks in code: the team name is exact, the incident ID is `None` or real, and a high severity is not met with "just monitor". A failure goes back to the agent with the reason; after two retries the workflow stops and asks for manual routing. |
| Validate Decision | Checks that the first action fits the severity and the tone fits the urgency, using simple rules. |
| Final Summary | A plain-language message. The contact details are copied from the sheet, not from the agent. |

## Thresholds and why

- **Urgency:** under 15 minutes is `new`, 15 to 59 is `ongoing`, 60 or more is `prolonged`. These are my own cut-offs: a quarter of an hour is long enough that a report is probably real rather than a blip, and an hour without a fix is long enough to call the incident prolonged.
- **Severity:** 100 or more customers is `high`, 10 or more is `medium`, fewer is `low`. If the report mentions payments, checkout, charges or a wide outage, severity goes up one level, because money and buying are the most costly things to break.
- Plain-language inputs such as "about 120 customers" or "2 hours" are understood. Anything that is not a number is treated as 0 and noted.

## Set up the Google Sheet

Fastest route: in Google Sheets choose **File > Import > Upload** and upload [data/ShopNow_Support_Data.xlsx](data/ShopNow_Support_Data.xlsx) with "Create new spreadsheet". It already has the two tabs, **Team Directory** and **Incident History**, with headers in row 1. Rename the spreadsheet "ShopNow Support Data".

The same data is in [data/team_directory.csv](data/team_directory.csv) and [data/incident_history.csv](data/incident_history.csv) if you prefer to import each into its own tab. The history has one extra incident (INC-094) so a search outage has a past match. Run `python scripts/build_sheet_xlsx.py` to rebuild the Excel file after editing a CSV.

## Import and configure

1. In n8n choose **Import from file** and select [workflow/shopnow_incident_routing.json](workflow/shopnow_incident_routing.json).
2. Create credentials for **Google Sheets** (OAuth2) and **Groq**, then select them on the relevant nodes. No API credentials are stored in the export.
3. In all four Google Sheets nodes (`Read Team Directory`, `Read Incident History`, `Team Directory Tool`, `Incident History Tool`), pick your document and the matching tab.
4. If the Groq model name does not suit your account, change it in `Groq Chat Model`. It needs reliable tool calling.
5. Run with **Execute workflow**. The answer is the output of `Final Summary`.

## Try these inputs

Edit `Incident Input` for each run. The same cases, with the expected result, are in [data/test_inputs.json](data/test_inputs.json) to copy from.

| Case | Input | Expected |
|---|---|---|
| Checkout failure | "Checkout fails at the payment step, 'Something went wrong'", 150 customers, 20 minutes | Payments backend, high severity, ongoing, cites INC-101 |
| Search outage | "Search returns nothing for every query", 30 customers, 45 minutes | Catalog and search, cites INC-094 |
| No past match | "Product images show the wrong picture", 5 customers, 5 minutes | Catalog and search, low severity, "no matching past incident", history tool not needed |
| Redaction | Add an email, a phone number and a card number to the summary | They appear as `[EMAIL]`, `[PHONE]`, `[NUMBER]` in the prompt |

## Develop and test

The logic for every Code node lives in [src/nodes](src/nodes) as plain functions, and the system prompt is in [src/system_prompt.txt](src/system_prompt.txt). Do not edit the generated JSON by hand.

```powershell
npm run build   # regenerate workflow/shopnow_incident_routing.json
npm test        # 38 tests, no dependencies
```

The tests cover the redaction, thresholds, each output check, the retry limit, and a simulated run of the generated workflow (with a scripted agent and the CSV data standing in for the sheets).

## What the tests cannot show

The tests do not call a real model or Google Sheets. Whether the agent calls the incident history tool at the right times, and how it words its answer, has to be checked in n8n with a real model.
