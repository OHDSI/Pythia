<h1 align="center">Pythia</h1>

<p align="center">
  An AI assistant for designing OMOP cohorts, built into ATLAS v3.0.
</p>

Describe the cohort you want in plain language and Pythia builds it with you.
It searches the vocabulary of the database you are connected to, then proposes
each part of the definition as a card: the entry event, the inclusion rules,
the exclusions, the observation window. You accept or reject each card, and only
what you accept reaches the cohort editor.

Two things it will not do. It will not put a concept in your cohort unless that
concept came back from a search against your own data source, so it cannot
quietly invent a code that does not exist there. And it will not tell you what
an analysis shows without reading the generated result first. 

For the optional Strategus study advisor, see [Sibyl deployment and review](docs/sibyl.md). Set `PYTHIA_BLOCK_PATIENT_DATA=true` on Sibyl deployments.

## Two ways to run it

**On its own**, using the stack in this repository: ATLAS, the assistant, and a
demo database, on one machine. That is what the rest of this page describes, and
it is the quickest way to try Pythia.

**As part of [Data2Evidence](https://github.com/OHDSI/Data2Evidence)**, the wider
OHDSI platform, where Pythia ships alongside the rest of its services and runs
against your own data. Follow that project's instructions instead of the ones
below.

## What you need

* Docker, with about 10 GB of free disk for the images and the demo database.
* Node.js 24, to build the Pythia panel that ATLAS loads.
* An AWS Bedrock API key, so Pythia has a model to think with. Everything else
  still runs without one, but the assistant cannot answer.

## Getting started

```bash
git clone https://github.com/OHDSI/Pythia.git
cd Pythia
cp .env.example .env     # put your Bedrock key in AWS_BEARER_TOKEN_BEDROCK
npm ci && npm run e2e:assets   # builds the Pythia panel into frontend-assets/
sh scripts/start-stack.sh
```

The startup script prepares the private `secrets/` directory for the trex container user on first boot and waits for Compose readiness. Existing keys stay in place.

Without `frontend-assets/` the ATLAS container does not start. Run
`npm run e2e:assets` again after changing the panel's code.

Open <https://localhost> and sign in as `admin` / `admin`. The certificate is
self-signed, so your browser warns you once before letting you through.

The first start downloads about 10 GB and loads the demo database, which takes a
few minutes. `docker compose logs -f atlas3-webapi` follows WebAPI as it comes up.
ATLAS is ready when <https://localhost/WebAPI/info> answers.

## Your first cohort

Go to **Cohort Definitions**, choose **New Cohort**, and open Pythia with the
chat button in the bottom right.

Ask for something the demo data can answer, for example:

> Build me a cohort of adults with osteoarthritis starting ibuprofen, excluding
> anyone with a previous gastrointestinal bleed.

Pythia searches for the concepts, then sends a card for each part of the
definition. Accept the ones you want and reject the rest; a rejected card is not
a dead end, and it will offer a different approach. When the definition looks
right, ask it to save and generate the cohort, then ask what the numbers show.
It reads the attrition and tells you which rule removed whom.

The demo database is Eunomia, a synthetic dataset of about 2,700 patients
covering common complaints such as osteoarthritis, sinusitis and bronchitis. It
is small enough to run on a laptop, so cohorts generate in seconds, and it is
worth knowing that many real world concepts are simply absent from it. If Pythia
says it cannot find a drug or condition, that is usually the data rather than
the assistant.

## What is running

`docker compose up` starts four containers:

| | |
|---|---|
| ATLAS | the OHDSI cohort builder, with the Pythia panel added, served over HTTPS |
| WebAPI | the standard OHDSI WebAPI, with the trexsql plugin added for live patient counts; the plugin also runs trex, which runs Pythia |
| Eunomia database | ATLAS metadata and the demo patient data |
| trex database | trex's own storage |

WebAPI is available at <http://localhost:8080/WebAPI> if you want to reach it
directly. trex is not: it runs inside WebAPI and listens only on WebAPI's own
`localhost`. ATLAS and anything else
reaches it through WebAPI, under `/WebAPI/trex/`, with a WebAPI sign-in, and
trex then acts as that WebAPI user. Everyone who can sign in can use Pythia;
the rest of trex is for WebAPI administrators. Those rights are the WebAPI
permissions `trex:pythia`, `trex:access` and `trex:admin`, set up by
`atlasdb/220_trex_permissions.sql`.

## Configuration

Everything is set in `.env`, and every option is listed in `.env.example` with
its default.

### Choosing the model

Pick the model Pythia answers with:

```bash
BAO_AGENT_MODEL=us.anthropic.claude-sonnet-4-6      # a Bedrock model id
BAO_AGENT_MODEL_SPEC=openai/openai.gpt-5.6-terra    # or a provider and model
```

`BAO_AGENT_MODEL_SPEC` takes precedence if you set both. A spec beginning with
`openai/` is sent to an OpenAI-compatible endpoint on Bedrock; set
`OPENAI_BASE_URL` to use a different one. The `BAO_` prefix is historical and
simply names the service that runs the assistant.

OpenAI and Anthropic models can be reached directly or through AWS, Azure or
Google Cloud. Put the settings for the route you use in `.env`:

| Route | `BAO_AGENT_MODEL_SPEC` | Settings |
|---|---|---|
| Anthropic API | `anthropic/<model>` | `ANTHROPIC_API_KEY` |
| OpenAI API | `openai/<model>` | `OPENAI_API_KEY`, `OPENAI_BASE_URL=https://api.openai.com/v1` |
| AWS Bedrock | `bedrock/<model>` (e.g. `bedrock/us.anthropic.<model>`) | `AWS_BEARER_TOKEN_BEDROCK`, or `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY` (+ `AWS_SESSION_TOKEN`); `AWS_REGION` |
| OpenAI models on AWS | `bedrock-openai/openai.<model>` | `AWS_BEARER_TOKEN_BEDROCK`, `AWS_REGION` |
| Azure OpenAI | `azure/<deployment>` | `AZURE_RESOURCE_NAME`, `AZURE_API_KEY` |
| Anthropic models in Microsoft Foundry | `azure-anthropic/<deployment>` | `ANTHROPIC_FOUNDRY_RESOURCE`, `ANTHROPIC_FOUNDRY_API_KEY` |
| Gemini on Google Cloud Vertex AI | `vertex/<model>` | `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_CREDENTIALS`, or `GOOGLE_VERTEX_API_KEY` alone |
| Anthropic models on Vertex AI | `vertex-anthropic/<model>` | `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION`, `GOOGLE_VERTEX_CREDENTIALS` |
| Partner models on Vertex AI (e.g. OpenAI gpt-oss) | `vertex-maas/<model>` | as above |

`GOOGLE_VERTEX_CREDENTIALS` is the service-account key JSON on one line. The
`bedrock-openai`, `azure`, `azure-anthropic` and `vertex*` routes and AWS access
keys need a trex build that includes them (OHDSI/trex#359); until the pinned
image does, point `TREX_IMAGE` at such a build. Restart WebAPI,
which runs trex, after changing any of these: `docker compose up -d atlas3-webapi`.

### Choosing versions

ATLAS, WebAPI and trex run at versions pinned in `docker-compose.yml`, so the
stack behaves the same on every machine. `ATLAS_IMAGE` and `TREX_IMAGE` point it
at a different build if you need one. WebAPI is the published upstream image at
`WEBAPI_DIGEST` with the released trexsql plugin `TREXSQL_VERSION`, and with
trex's extensions and server code taken from `TREX_IMAGE`;
`docker/webapi/Dockerfile` describes all three. Because of that build, the first
`docker compose up` takes a few minutes longer than later ones.

## Stopping and starting again

```bash
docker compose stop        # stop, keeping your cohorts and data
docker compose up -d       # pick up where you left off
docker compose down -v     # remove everything, including cohorts you saved
```

The live patient counts shown while you build a cohort come from a cache of the
demo database. You build it once from **Configuration** inside ATLAS; it is kept
in a Docker volume, so it survives a restart and is removed by `down -v`.

## If something is not right

**Pythia does not answer.** Its key is missing or rejected. Check
`AWS_BEARER_TOKEN_BEDROCK` in `.env`, then `docker compose up -d atlas3-webapi`
to pick up the change.

**ATLAS loads but has no data sources.** The demo database is still loading on
first start. `docker compose logs -f atlas3-webapi atlas3-db-init` shows when it
is ready.

**WebAPI is up but Pythia fails with `Decryption failed` in its log.** trex's
database was created with other keys than the ones in `secrets/`, for example
by an earlier install from another checkout. Use the earlier `secrets/` files,
or start trex's database afresh with `docker compose down` and
`docker volume rm atlas3-trex_trex-pgdata`, which deletes trex's stored data.

**Pythia says it cannot find a concept.** Eunomia is a small synthetic dataset
and many concepts are not in it. Try one of the conditions listed above.

## Testing

Run `npm run test:assertions` and `npm run test:coverage` after `npm ci`.
With the demo stack running, `npm run test:stack` exercises both approval
modes and the reference phenotypes without a model key. See the
[coverage plan and test guide](docs/testing-coverage-plan.md) for CI gates,
mutation testing and live evaluations.

## Releases

The [release guide](docs/releases.md) covers version tags, public npm packages (`pythia-plugin` and `pythia-agent`), prerelease channels and archive verification.
