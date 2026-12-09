# High Injury Network Progress Dashboard

Static website (HTML + CSS + JavaScript). No build step and no API keys.

## Host on GitHub Pages
1. Upload this whole folder to a GitHub repository (keep `data/streets_slim.geojson` in place).
2. **Settings → Pages**: Source = *Deploy from a branch*, Branch = `main`, folder = `/ (root)`.
3. The site goes live at `https://<user>.github.io/<repo>/`.

## Yearly data update
```
install.packages(c("sf", "jsonlite"))   # once, in R
```
then, in a terminal:
```
Rscript scripts/make_slim.R st_centerline_projects.geojson data/streets_slim.geojson
```
Commit the new `data/streets_slim.geojson`; the dashboard reads the columns from the file:
`HIN` (1/0), `LENGTH` (ft), `earliest_date`, and every other 0/1 column becomes a treatment filter
(matched to its `<name>_date` column). To give a new treatment a friendly name, add it to `NAMES` in `app.js`.
