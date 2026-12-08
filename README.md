# Beauty Library

A runnable prototype for a beauty marketing team. Search an existing footage index, inspect matches, and jump directly to those moments in the video player. TwelveLabs is the only external API. The browser uses hls.js for playback where needed.

## Run the demo

Install Node.js 22 or newer. From this directory:

```sh
npm ci
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The demo includes six playable product-motion fixtures and fictional annotations. Its local keyword matching only demonstrates the interface. Try **Red lipstick tutorial**, click **VR-402**, and switch between **Moments** and **Videos**. Choose a hit and click a matching range on the timeline to jump to its start.

## Connect a TwelveLabs library

1. Create or choose a video index with a Marengo model. Copy `.env.example` to `.env` and set the server-side API key and index ID.
   For the Beauty Library pilot, set `TWELVELABS_INDEX_ID=6b1777b335120dd848a54f99` and leave `TWELVELABS_KNOWLEDGE_STORE_ID` unset.
2. Set `TWELVELABS_SEARCH_OPTIONS` to the modalities supported by that index. The default is `visual`. On an index supporting spoken-word search, configure `visual,transcription` if that combination is supported.
3. Optionally set campaign names and featured SKUs in `.env` for clickable filters. Exact SKU input works without featured buttons. Enter live campaign labels as they appear in the index.
4. Restart the app. Existing videos are available for search. Playback requires an indexed asset with a ready TwelveLabs HLS stream.

The default listener is localhost. A shared deployment needs team authentication, HTTPS, and authorization for any restricted footage or talent usage rights. Keep the API key on the server. This prototype has one configured index and assumes its users have equal access to that index.

## Ingest and enrich

```sh
npm run ingest -- upload ./creative.mp4 "Spring Campaign" SV-201
npm run ingest -- index EXISTING_ASSET_ID "Spring Campaign" SV-201
npm run ingest -- enrich INDEXED_ASSET_ID
```

`upload` uploads a local file, waits for asset readiness, indexes with streaming enabled, and runs enrichment. It prints IDs at each stage. Resume with `index` or `enrich` if a later stage fails. For files above the 200 MB direct-upload limit, use [TwelveLabs multipart upload](https://docs.twelvelabs.io/v1.3/api-reference/upload-files/multipart-uploads), then run `index`. The campaign is optional. Use a dash to skip it when supplying authorized, catalog-confirmed SKU codes. Supply the full verified SKU set when revising those values. Rerunning enrichment with no SKU arguments preserves the existing verified set.

Pegasus extracts the format, product category, supported product-line names, and timestamped visual, on-screen text and spoken evidence. Observations include a model-assigned confidence grade. SKU candidates remain evidence. The verified SKU facet uses codes confirmed by the operator or an upstream catalog workflow. A video-level SKU match confirms the asset has that tag. Confirm the selected moment against its evidence before using it.

## Architecture

```mermaid
flowchart TD
  A[Upload or existing asset] --> B[Marengo index]
  A --> C[Pegasus analysis]
  C --> D[Evidence and metadata validation]
  D --> B
  B --> E[Ranked videos and moments]
  E --> F[HLS player and matching ranges]
```

| Data | Representation | Source |
|---|---|---|
| Format, category, campaign | Exact string fields | Pegasus for format and category. Campaign from the asset owner. |
| Verified SKUs | Canonical SKU array and one exact-match Boolean per approved SKU | Catalog or operator confirmation |
| Visual facets | Boolean flags such as `visual_application` | Medium- or high-confidence timestamped observations |
| Possible product lines | `inferred_product_lines` string array | Pegasus observations |
| Timestamped evidence | `beauty_evidence_v1` JSON string with start, end, observation, modality and confidence | Pegasus structured analysis. Model and schema version are recorded separately. |
| Query hit | Source ID, interval, rank and available transcription | Marengo search response |

In Index mode, format, product category, and visual attribute controls add descriptive cues to the Marengo search. These controls also work without typed text and use the existing indexed footage without new uploads or tags. Results are ranked visual matches. Campaign and verified SKU controls use exact metadata attached to the index. The Moments view requests clip grouping. The Videos view requests video grouping and lets editors jump directly to the matching intervals. A blank query with no visual filters lists ready indexed assets and applies any exact metadata filters to each fetched browse page. **Load more** continues through the library. Semantic queries use native index-wide filtering. Hit intervals come from TwelveLabs and the editor fetches the source on selection.

## Production decisions for the pilot

- **Catalog scale.** Load the approved product list from a versioned catalog export. Resolve exact identifiers with deterministic matching and generate a narrow candidate set from aliases and observed text. Use product reference images and known campaign assets to help disambiguate packaging. Send ambiguous variants to review. A sparse Boolean per verified SKU avoids assuming undocumented array-membership behavior in the prototype. Validate metadata limits and index latency with real multi-SKU assets before choosing the production representation.
- **Brief appearances.** For long videos, move from a whole-asset summary to overlapping analysis windows with deduplicated timestamped observations. Keep candidate evidence at moment level. Store full evidence outside the flat metadata projection in a local application datastore if platform field limits require it. Use a durable job queue with a unique asset-plus-schema job key, bounded concurrency, and retries guided by rate-limit responses. The prototype processes one asset at a time.
- **Quality.** Build a labeled set covering application versus packshot, visually similar shades, multi-product footage, brief appearances, lighting, on-screen text and spoken mentions. Measure moment recall at 10 results, timestamp overlap with editor labels, verified SKU precision, and precision/coverage for each confidence grade. Treat rank and self-reported analysis confidence as separate signals. Keep manually reviewed truth and rights metadata authoritative.

## API references

- [Search requests](https://docs.twelvelabs.io/v1.3/api-reference/any-to-video-search/make-search-request)
- [Search filters](https://docs.twelvelabs.io/docs/guides/search/filtering)
- [Indexed asset workflow](https://docs.twelvelabs.io/v1.3/api-reference/index-content)
- [Structured Pegasus analysis](https://docs.twelvelabs.io/v1.3/docs/guides/analyze-videos-and-images/structured-responses)

## Deploy the demo on Render

Push the contents of this directory to a separate GitHub repository, with the Dockerfile and render.yaml at the repository root. In Render, create a Blueprint from that repository. The Blueprint provisions a Free Docker web service with the /healthz probe. Alternatively, create a Web Service from the repository and select Docker and the Free instance type, then enter /healthz as the health check path.

The container listens on 0.0.0.0, and uses Render's PORT. Leave TwelveLabs variables unset for the public demo. Before connecting restricted footage, put the service behind team authentication and verify access controls. Add TwelveLabs credentials in Render's Environment settings for the protected service.

## Connect an existing TwelveLabs Knowledge Store

Set `TWELVELABS_KNOWLEDGE_STORE_ID` to the store's `ks_…` ID and `TWELVELABS_API_KEY` to a key with access. You can leave the Index ID unset. The web app lists ready video items, searches the store for matching moments, and refreshes the source asset's signed HLS manifest for playback. It does not upload or reindex the footage. The existing ingestion CLI is for the separate Index workflow.

Set `BEAUTY_ACCESS_PASSWORD` on Render for live footage. Sign in as `beauty` with that password over HTTPS. This shared access gate is intended for a pilot. The health endpoint remains available to Render without credentials.

Knowledge Store facets use custom metadata. Populate `format`, `category`, `campaign`, the `visual_*` booleans, and `verified_skus` where applicable. Use consistent labels and uppercase verified SKU codes. Unlabeled footage can still appear in natural-language search.

The existing-index flow follows birdseye-sar: list ready indexed assets, check readiness on selection, and reuse their TwelveLabs IDs. Video review follows RIDGELINE-SAR: show matching time ranges and seek directly when a range is selected. Beauty Library uses the existing TwelveLabs HLS stream and keeps the separate GitHub-to-Render Docker deployment.
