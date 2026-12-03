# Live R components (RTS / Observatory)

Markdown2 documents can embed live **R** statistical components powered by [RTS / Observatory](../../RTS/README.md) and WebR. Readers can inspect plots, interactive Observatory time-series charts, data frames, and console output — and edit & re-run the R code right inside the document.

## A statistical plot (`text/vnd.rts`)

Declare a resource with `type="text/vnd.rts"` (or `type="text/vnd.observatory.r"`). Until you allow `webr.r-wasm.org`, the R source stays safely visible as code:

<<<NORMAL_DIST type="text/vnd.rts" title="Normal Distribution Sample"
set.seed(42)
x <- rnorm(500, mean = 10, sd = 2)
hist(x, breaks = 24, col = "#0f6b5f", border = "white", main = "Sampled Normal (n = 500)", xlab = "Value")
summary(x)
NORMAL_DIST

## Fenced `rts` block

Compatibility code fences named `rts`, `observatory`, or `r-live` render as live R components too (while plain `r` fences remain read-only syntax-highlighted code):

```rts
df <- data.frame(
  quarter = c("Q1", "Q2", "Q3", "Q4"),
  revenue = c(120, 148, 162, 195),
  margin  = c(0.22, 0.25, 0.27, 0.31)
)
print(df)
barplot(df$revenue, names.arg = df$quarter, col = "#0f6b5f", main = "Quarterly Revenue")
```

## Observatory time-series analysis

The bundled `observatory` R package is pre-loaded inside the sandbox with offline demo telemetry and synthetic worlds:

<<<LATENCY type="text/vnd.rts" title="Checkout Latency & Baseline" rts-mode="manual" rts-code="show" rts-window="now-5y"
latency <- metrics("http_request_duration_seconds") |>
collect()

summary(latency$value)
LATENCY

## Attributes

| Attribute      | Values                  | Default                            | Purpose                                              |
| -------------- | ----------------------- | ---------------------------------- | ---------------------------------------------------- |
| `title`        | text                    | `R Component`                      | Header label                                         |
| `rts-mode`     | `auto`, `manual`        | `auto`                             | Run on load, or wait for the reader to click **Run** |
| `rts-code`     | `show`, `hide`          | `hide` (`auto`), `show` (`manual`) | Initial state of the code editor                     |
| `rts-editable` | `true`, `false`         | `true`                             | Allow readers to edit and re-run the R code          |
| `rts-window`   | e.g. `now-1h`, `now-5y` | `now-5y`                           | Default Observatory `time_window`                    |

## Security model

- **Waits for permission.** Opening a document never fetches WebR on its own. You allow `webr.r-wasm.org` per resource or in **Remote…**.
- **Opaque sandbox.** WebR runs inside a `sandbox="allow-scripts"` iframe with no `allow-same-origin`, so R code cannot reach the app, your files, storage, or keys.
- **Offline data by default.** External network fetches from Observatory data adapters are disabled inside document embeds; pure R computation, base graphics, demo telemetry, and synthetic worlds work without leaking document data.
