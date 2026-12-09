#!/usr/bin/env Rscript
# Shrink the yearly street-centerline GeoJSON for the web dashboard.
#
# Usage (from the project folder):
#   Rscript scripts/make_slim.R st_centerline_projects.geojson [data/streets_slim.geojson] [epsg]
#
# Needs:  install.packages(c("sf", "jsonlite"))
#
# What it does
#   * converts coordinates to longitude/latitude (EPSG:4326). If the file holds
#     projected coordinates (default EPSG:2272, PA South State Plane ft) give the epsg as 3rd argument
#   * rounds coordinates to 5 decimals (about 1 m)
#   * keeps every column for HIN segments; non-HIN streets keep geometry only (background lines)
suppressPackageStartupMessages({ library(sf); library(jsonlite) })

args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 1) stop("Usage: Rscript scripts/make_slim.R <input.geojson> [output.geojson] [epsg]")
src  <- args[1]
dst  <- if (length(args) >= 2) args[2] else file.path("data", "streets_slim.geojson")
epsg <- if (length(args) >= 3) as.integer(args[3]) else 2272L

x <- st_read(src, quiet = TRUE, stringsAsFactors = FALSE)
x <- x[!st_is_empty(x), ]

# GeoJSON is assumed to be lon/lat; if the numbers are far outside that range they are projected feet
bb <- st_bbox(x)
if (max(abs(bb[c("xmin", "xmax")])) > 180) x <- suppressWarnings(st_set_crs(x, epsg))
x <- st_transform(x, 4326)

hin_col <- names(x)[tolower(names(x)) == "hin"][1]
if (is.na(hin_col)) stop("No 'HIN' column found in the file.")
is_hin <- as.character(x[[hin_col]]) %in% c("1", "1.0", "TRUE", "true")

hin   <- x[is_hin, ]
other <- x[!is_hin, hin_col]
other[[hin_col]] <- 0L

# Write each part with 5-decimal coordinates, then stitch them into one FeatureCollection
f1 <- tempfile(fileext = ".geojson"); f2 <- tempfile(fileext = ".geojson")
opts <- "COORDINATE_PRECISION=5"
st_write(hin,   f1, driver = "GeoJSON", layer_options = opts, quiet = TRUE)
st_write(other, f2, driver = "GeoJSON", layer_options = opts, quiet = TRUE)
a <- fromJSON(f1, simplifyVector = FALSE)
b <- fromJSON(f2, simplifyVector = FALSE)
out <- list(type = "FeatureCollection", features = c(a$features, b$features))
write(toJSON(out, auto_unbox = TRUE, null = "null", digits = NA), dst)
unlink(c(f1, f2))

cat(sprintf("%s segments (%s on HIN) -> %s (%.1f MB)\n",
            format(nrow(x), big.mark = ","), format(sum(is_hin), big.mark = ","),
            dst, file.size(dst) / 1e6))
