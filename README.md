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
* An AWS Bedrock API key, so Pythia has a model to think with. Everything else
  still runs without one, but the assistant cannot answer.

## Getting started

```bash
git clone https://github.com/OHDSI/Pythia.git
cd Pythia
cp .env.example .env     # put your Bedrock key in AWS_BEARER_TOKEN_BEDROCK
docker compose up -d
```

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

`docker compose up` starts five containers:

| | |
|---|---|
| ATLAS | the OHDSI cohort builder, with the Pythia panel added, served over HTTPS |
| WebAPI | the standard OHDSI WebAPI, with the trexsql plugin added for live patient counts |
| trex | runs Pythia |
| Eunomia database | ATLAS metadata and the demo patient data |
| trex database | trex's own storage |

WebAPI is available at <http://localhost:8080/WebAPI> if you want to reach it
directly. trex is not: it has no port of its own. ATLAS and anything else
reaches it through WebAPI, under `/WebAPI/trex/`, with a WebAPI sign-in, and
trex then acts as that WebAPI user. Everyone who can sign in can use Pythia;
the rest of trex is for WebAPI administrators. Those rights are the WebAPI
permissions `trex:pythia`, `trex:access` and `trex:admin`, set up by
`atlasdb/220_trex_permissions.sql`.

### Running trex inside WebAPI

The trexsql plugin can also start trex inside the WebAPI process, so there is
no separate trex container and trex listens only on WebAPI's own `localhost`.
The stack above does not do this; these are the steps to set it up by hand.

The plugin jar carries the database engine but not trex's server. WebAPI also
needs four trex extensions (`pool`, `db`, `trexas`, `migration`), the server
code trex runs (`/usr/src/core` in the trex image, about 1.9 GB with its
dependencies), and `git`. All of them must come from the same trex build as the
jar. The plugin also has to attach trex's database itself, which needs a trexsql
jar with OHDSI/trex#407; until `TREX_REF` includes it, point `TREX_REF` and
`TREX_IMAGE` at a build that does.

1. Build a WebAPI image that holds those parts, on top of the one this stack
   builds (`docker compose build atlas3-webapi`):

   ```dockerfile
   ARG TREX_IMAGE=ghcr.io/ohdsi/trexsql@sha256:...   # same as TREX_IMAGE in docker-compose.yml
   FROM ${TREX_IMAGE} AS trex
   FROM atlas3-webapi:local
   USER root
   # trex starts its services from here, one <name>.trex per extension.
   COPY --from=trex /usr/lib/trexsql/extensions/ /opt/trex/extensions/
   # The plugin looks for <name>/<name>.trex, and writes into this folder.
   RUN for n in pool db trexas migration; do mkdir -p /opt/trex/ext-tree/$n; \
         ln -s /opt/trex/extensions/$n.trex /opt/trex/ext-tree/$n/$n.trex; done; \
       chown -R 101:0 /opt/trex/ext-tree
   COPY --from=trex /usr/src/core/ /usr/src/core/
   COPY --from=trex /usr/src/node_modules/ /usr/src/node_modules/
   COPY --from=trex /usr/src/functions/ /usr/src/functions/
   COPY --from=trex /usr/src/plugins/ /usr/src/plugins/
   COPY --from=trex /usr/src/vendor/ /usr/src/vendor/
   COPY --from=trex /usr/src/package.json /usr/src/deno.json /usr/src/
   # trex looks for its server code under <working directory>/core.
   RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /usr/src/plugins-dev && chown 101:0 /usr/src/plugins-dev \
    && ln -s /usr/src/core /var/lib/ohdsi/webapi/core
   USER 101
   ```

2. Create trex's tables once, with the trex image, before WebAPI first starts.
   `--check` loads the extensions, runs the migrations in `SCHEMA_DIR` and
   exits; the empty `SWARM_CONFIG` keeps it from starting trex's server while
   it does (it logs a harmless parse warning):

   ```bash
   docker compose run --rm -e SWARM_CONFIG= trex --check
   ```

3. Start WebAPI from the new image. Give it the keys in `secrets/root.env` and
   `secrets/derived.env` and your model settings from `.env` (as `env_file`),
   mount `./agent/plugin` at `/usr/src/plugins-dev/pythia`, and add these
   settings to the ones it already has:

   ```yaml
   SWARM_NODE: trex
   SWARM_CONFIG: >-
     {"cluster_id":"local","nodes":{"trex":{"gossip_addr":"127.0.0.1:4200","data_node":true,
     "extensions":[{"name":"trexas","config":{"host":"127.0.0.1","port":8001,
     "main_service_path":"/usr/src/core/server","event_worker_path":"/usr/src/core/event",
     "max_parallelism":64,"global_max_parallelism":128}}]}}}
   EXTENSION_DIR: /opt/trex/extensions
   TREX_EXTENSIONS_PATH: /opt/trex/ext-tree
   SCHEMA_DIR: /usr/src/core/schema
   PLUGINS_PATH: /usr/src/plugins
   PLUGINS_DEV_PATH: /usr/src/plugins-dev
   BASE_PATH: /trex
   BETTER_AUTH_URL: http://localhost:8001/trex
   WEBAPI_NATIVE_ENABLED: "false"
   TREX_UPSTREAM_BASE: http://127.0.0.1:8001
   BAO_AGENT_WEBAPI_URL: http://127.0.0.1:8080/WebAPI
   TREX_AGENTS_DEFAULT_MODEL: bedrock/minimax.minimax-m2.5   # or your model
   ```

   `SWARM_CONFIG` is what makes the plugin start trex. Leave the `trex` service
   out; `trex-init` and the trex database stay.

trex is up when WebAPI's log shows `trexas: started on 127.0.0.1:8001` and
`Registered plugin pythia-agent`, and Pythia then works in ATLAS as before.
The trade-off is that WebAPI and Pythia now restart together: changing the model
means restarting WebAPI, and a crash in either takes down both.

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
image does, point `TREX_IMAGE` at such a build. Restart trex after
changing any of these: `docker compose up -d trex`.

### Choosing versions

ATLAS, WebAPI and trex run at versions pinned in `docker-compose.yml`, so the
stack behaves the same on every machine. `ATLAS_IMAGE` and `TREX_IMAGE` point it
at a different build if you need one. WebAPI is the upstream image at
`WEBAPI_DIGEST` with the trexsql plugin built from the trex commit `TREX_REF`;
`docker/webapi/Dockerfile` describes both. Because of that build, the first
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
`AWS_BEARER_TOKEN_BEDROCK` in `.env`, then `docker compose up -d trex` to pick
up the change.

**ATLAS loads but has no data sources.** The demo database is still loading on
first start. `docker compose logs -f atlas3-webapi atlas3-db-init` shows when it
is ready.

**Pythia says it cannot find a concept.** Eunomia is a small synthetic dataset
and many concepts are not in it. Try one of the conditions listed above.
