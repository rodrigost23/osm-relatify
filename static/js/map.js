import { createElementFromHTML, mapboxToken } from "./utils.js"

// map
function getInitialMapView() {
    const hash = window.location.hash
    const hashPattern = /map=(\d+)\/(-?\d+\.\d+)\/(-?\d+\.\d+)/

    if (hashPattern.test(hash)) {
        const [_, zoom, lat, lng] = hash.match(hashPattern)
        return [Number.parseFloat(lat), Number.parseFloat(lng), Number.parseInt(zoom, 10)]
    }

    return [52.232, 21.0068, 6] // default view
}

const [defaultLat, defaultLng, defaultZoom] = getInitialMapView()

export const canvasRenderer = L.canvas({
    padding: 0,
})

// Neither tile server draws past z19, so beyond that the z19 tiles are stretched rather
// than asked for tiles that do not exist. Blurry, but the two sides of a road and the
// stop position between them are far easier to tell apart with the room to spare.
const MAX_ZOOM = 21
const MAX_TILE_ZOOM = 19
const IMAGERY_MIN_ZOOM = 17

export const map = L.map("map", {
    center: [defaultLat, defaultLng],
    zoom: defaultZoom,
    zoomControl: false,
    // Fixed, rather than taken from the tile layers: the imagery's two halves each cover
    // only part of the range, and switching to it would zoom the map into their limits.
    minZoom: 0,
    maxZoom: MAX_ZOOM,
})

// openstreetmap-like url hash
export function getLocationHash() {
    const center = map.getCenter()
    const zoom = map.getZoom()
    return `map=${zoom}/${center.lat.toFixed(6)}/${center.lng.toFixed(6)}`
}

export const openInOpenStreetMap = (path) => {
    if (!path) path = ""

    window.open(`https://www.openstreetmap.org/${path}#${getLocationHash()}`, "_blank")
}

function updateUrl() {
    window.location.hash = getLocationHash()
}

map.on("moveend", updateUrl)
map.on("zoomend", updateUrl)

map.on("contextmenu", (e) => {
    // prevent default right-click context menu from appearing
    // this is not to hide anything, it's just for convenience
    e.originalEvent.preventDefault()
})

// map tiles
const attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

// Imagery is there for placing stops, so it only shows from IMAGERY_MIN_ZOOM: further out
// the OSM map is drawn in its place. The name is what goes in imagery_used.
const imageryLayer = (name, url, imageryAttribution, tileOptions = {}) =>
    L.layerGroup(
        [
            L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
                attribution: attribution,
                maxZoom: IMAGERY_MIN_ZOOM - 1,
            }),
            L.tileLayer(url, {
                attribution: imageryAttribution,
                minZoom: IMAGERY_MIN_ZOOM,
                maxZoom: MAX_ZOOM,
                maxNativeZoom: MAX_TILE_ZOOM,
                ...tileOptions,
            }),
        ],
        { imagery: name },
    )

const baseLayers = {
    OpenStreetMap: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: attribution,
        maxZoom: MAX_ZOOM,
        maxNativeZoom: MAX_TILE_ZOOM,
    }),
    "OpenStreetMap DE": L.tileLayer("https://tile.openstreetmap.de/{z}/{x}/{y}.png", {
        attribution: attribution,
        maxZoom: MAX_ZOOM,
        maxNativeZoom: MAX_TILE_ZOOM,
    }),
    // Esri permits tracing its imagery into OSM
    "Esri World Imagery (zoom 17+)": imageryLayer(
        "Esri World Imagery",
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        'Imagery &copy; <a href="https://www.esri.com/" target="_blank">Esri</a> and its providers',
    ),
}

// Mapbox permits tracing its imagery into OSM too, but needs a token of our own; see
// MAPBOX_TOKEN in config.py. The tiles come from the satellite style through the Static
// Tiles API: newer accounts are refused the older /v4/mapbox.satellite raster tiles with
// a 429. They are 512px, one level up, as each tile is billed: a quarter of the requests.
if (mapboxToken) {
    baseLayers["Mapbox Satellite (zoom 17+)"] = imageryLayer(
        "Mapbox Satellite",
        `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/512/{z}/{x}/{y}{r}?access_token=${encodeURIComponent(mapboxToken)}`,
        '&copy; <a href="https://www.mapbox.com/about/maps/" target="_blank">Mapbox</a> ' +
            '&copy; <a href="https://www.maxar.com/" target="_blank">Maxar</a> ' +
            '<strong><a href="https://apps.mapbox.com/feedback/" target="_blank">Improve this map</a></strong>',
        { tileSize: 512, zoomOffset: -1 },
    )
}

const selectedBaseLayer = localStorage.getItem("baseLayer")
let activeBaseLayerName = selectedBaseLayer in baseLayers ? selectedBaseLayer : "OpenStreetMap"

baseLayers[activeBaseLayerName].addTo(map)

// The map's own controls share the bottom-right corner, away from the floating panel on
// the left and the account pill at the top right. Leaflet stacks a corner's controls
// bottom-up in the order they are added, so the layer picker goes in last to sit on top.
// collapsed: false and a toggle of our own, so the list is a popover that opens on click
// like the design's menus, not Leaflet's hover-to-expand box
const layersControl = L.control.layers(baseLayers, undefined, { position: "bottomright", collapsed: false })

// the imagery shown since the last upload, which the next changeset credits
const imageryUsed = new Set()

const shownImagery = () =>
    map.getZoom() >= IMAGERY_MIN_ZOOM ? baseLayers[activeBaseLayerName].options.imagery : undefined

export const isImageryActive = () => shownImagery() !== undefined

const noteImageryUsed = () => {
    if (isImageryActive()) imageryUsed.add(shownImagery())
}

noteImageryUsed()

export const imageryUsedPayload = () => [...imageryUsed]

// after an upload, only what stays on screen is used for the next one
export function resetImageryUsed() {
    imageryUsed.clear()
    noteImageryUsed()
}

// "imagerychange" tells the layers drawn over the map when imagery comes or goes, be it
// from picking another base layer or from zooming across IMAGERY_MIN_ZOOM
let imageryWasActive = isImageryActive()

const onImageryMaybeChanged = () => {
    noteImageryUsed()
    if (isImageryActive() === imageryWasActive) return
    imageryWasActive = isImageryActive()
    map.fire("imagerychange")
}

map.on("baselayerchange", (e) => {
    localStorage.setItem("baseLayer", e.name)
    activeBaseLayerName = e.name
    onImageryMaybeChanged()
})

map.on("zoomend", onImageryMaybeChanged)

// map controls
L.control.scale({ position: "bottomleft" }).addTo(map)

// where the user is
class LocateButton extends L.Control {
    onAdd = () => {
        const div = createElementFromHTML(`
            <div class="leaflet-bar leaflet-control leaflet-control-custom" title="Show my location">
                <a href="javascript:;" role="button" aria-label="Show my location">
                    <span class="material-symbols-outlined" aria-hidden="true">my_location</span>
                </a>
            </div>`)

        L.DomEvent.disableClickPropagation(div)
        div.onclick = () => map.locate({ setView: true, maxZoom: 17 })

        return div
    }
}

map.on("locationerror", (e) => {
    window.showMessage?.("warning", "Location unavailable", e.message)
})

new LocateButton({ position: "bottomright" }).addTo(map)
L.control.zoom({ position: "bottomright" }).addTo(map)

// open in openstreetmap
class OsmButton extends L.Control {
    onAdd = () => {
        const div = createElementFromHTML(`
            <div class="leaflet-bar leaflet-control leaflet-control-custom" title="Open in OpenStreetMap">
                <a href="javascript:;" role="button" aria-label="Open in OpenStreetMap">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.672 23.969c-.352-.089-.534-.234-1.471-1.168C.085 21.688.014 21.579.018 20.999c0-.645-.196-.414 3.368-3.986 3.6-3.608 3.415-3.451 4.064-3.449.302 0 .378.016.62.14l.277.14 1.744-1.744-.218-.343c-.425-.662-.825-1.629-1.006-2.429a7.657 7.657 0 0 1 1.479-6.44c2.49-3.12 6.959-3.812 10.26-1.588 1.812 1.218 2.99 3.099 3.328 5.314.07.467.07 1.579 0 2.074a7.554 7.554 0 0 1-2.205 4.402 6.712 6.712 0 0 1-1.943 1.401c-.959.483-1.775.71-2.881.803-1.573.131-3.32-.305-4.656-1.163l-.343-.218-1.744 1.744.14.28c.125.241.14.316.14.617.003.651.156.467-3.426 4.049-2.761 2.756-3.186 3.164-3.398 3.261-.271.125-.69.171-.945.106zM17.485 13.95a6.425 6.425 0 0 0 4.603-3.51c1.391-2.899.455-6.306-2.227-8.108-.638-.43-1.529-.794-2.367-.962-.581-.117-1.809-.104-2.414.025a6.593 6.593 0 0 0-2.452 1.064c-.444.315-1.177 1.048-1.487 1.487a6.384 6.384 0 0 0 .38 7.907 6.406 6.406 0 0 0 3.901 2.136c.509.078 1.542.058 2.065-.037zm-3.738 7.376a80.97 80.97 0 0 1-2.196-.651c-.025-.028 1.207-4.396 1.257-4.449.023-.026 4.242 1.152 4.414 1.236.062.026-.003.288-.525 2.102a398.513 398.513 0 0 0-.635 2.236c-.025.087-.069.156-.097.156-.028-.003-1.028-.287-2.219-.631zm2.912.524c0-.053 1.227-4.333 1.246-4.347.047-.034 4.324-1.23 4.341-1.211.019.019-1.199 4.337-1.23 4.36-.02.019-4.126 1.191-4.259 1.218-.054.011-.098 0-.098-.019zm-7.105-1.911c.846-.852 1.599-1.627 1.674-1.728.171-.218.405-.732.472-1.015.026-.118.053-.352.058-.522l.011-.307.182-.051c.103-.028.193-.044.202-.034.023.025-1.207 4.321-1.246 4.36-.02.016-.677.213-1.464.436l-1.425.405 1.537-1.542zm8.289-3.06a1.371 1.371 0 0 1-.059-.187l-.044-.156.156-.028c1.339-.227 2.776-.856 3.908-1.713.16-.125.252-.171.265-.134.054.165.272.95.265.959-.034.034-4.48 1.282-4.492 1.261zm-15.083-1.3c-.05-.039-1.179-3.866-1.264-4.29-.016-.084.146-.044 2.174.536 2.121.604 2.192.629 2.222.74.028.098.011.129-.125.223-.084.059-.769.724-1.523 1.479a63.877 63.877 0 0 1-1.39 1.367c-.016 0-.056-.025-.093-.054zm.821-4.378c-1.188-.343-2.164-.623-2.167-.626-.016-.012 1.261-4.433 1.285-4.46.022-.022 4.422 1.211 4.469 1.252.009.009-.269 1.017-.618 2.239-.576 2.02-.643 2.224-.723 2.22-.05-.003-1.059-.285-2.247-.626zm2.959.538c.012-.031.212-.723.444-1.534l.42-1.476.056.321c.093.556.265 1.188.464 1.741.106.296.187.539.181.545-.008.006-.332.101-.719.212-.389.109-.741.21-.786.224-.058.016-.075.006-.059-.034zM4.905 6.112c-1.187-.339-2.167-.635-2.18-.654-.04-.062-1.246-4.321-1.23-4.338.026-.025 4.31 1.204 4.351 1.246.047.051 1.28 4.379 1.246 4.376L4.91 6.113zm2.148-1.713l-.519-1.806-.078-.28 1.693-.483c.934-.265 1.724-.495 1.76-.508.034-.016-.083.14-.26.336A8.729 8.729 0 0 0 7.69 5.23a4.348 4.348 0 0 0-.132.561c0 .293-.115-.025-.505-1.39z"/></svg>
                </a>
            </div>`)

        div.onclick = () => openInOpenStreetMap()

        return div
    }
}

new OsmButton({ position: "bottomright" }).addTo(map)
layersControl.addTo(map)

const layersMenu = layersControl.getContainer()
const layersToggle = layersMenu.querySelector(".leaflet-control-layers-toggle")

layersMenu.classList.add("layers-menu")
layersToggle.setAttribute("role", "button")
layersToggle.setAttribute("aria-label", "Switch base map layer")
layersToggle.setAttribute("title", "Switch base map layer")
layersToggle.addEventListener("click", (e) => {
    e.preventDefault()
    layersMenu.classList.toggle("layers-menu-open")
})

const closeLayersMenu = () => layersMenu.classList.remove("layers-menu-open")

// the same ARIA as the design's menus: a menu of menuitemradio rows, one of them checked
layersMenu.querySelector(".leaflet-control-layers-list").setAttribute("role", "menu")
layersMenu.querySelector(".leaflet-control-layers-list").setAttribute("aria-label", "Base map")

const layerRows = [...layersMenu.querySelectorAll(".leaflet-control-layers-base label")]

for (const row of layerRows) {
    const input = row.querySelector("input")

    row.setAttribute("role", "menuitemradio")
    row.tabIndex = 0
    // the row is the control; the native radio only carries the click through to Leaflet
    input.tabIndex = -1
    input.setAttribute("aria-hidden", "true")
    row.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return
        e.preventDefault()
        input.click()
    })
}

const syncLayerRows = () =>
    layerRows.forEach((row) => row.setAttribute("aria-checked", String(row.querySelector("input").checked)))

syncLayerRows()
map.on("baselayerchange", syncLayerRows)
map.on("click baselayerchange", closeLayersMenu)
document.addEventListener("keydown", (e) => e.key === "Escape" && closeLayersMenu())

// data download progress
class DownloadBar extends L.Control {
    onAdd = () => {
        const div = createElementFromHTML(`
            <div id="download-bar" class="leaflet-control download-bar d-none" role="status">
                <p>Downloading map data...</p>
                <div class="progress">
                    <div class="progress-bar progress-bar-striped progress-bar-animated" style="width:100%"></div>
                </div>
            </div>`)

        return div
    }
}

new DownloadBar({ position: "bottomright" }).addTo(map)

// The bar over the map, which is the one place a wait is visible wherever it started:
// panning to grow the area, or loading a relation from the menu or a route master's list.
export const showDownloadBar = (message = "Downloading map data...") => {
    const bar = document.getElementById("download-bar")

    bar.querySelector("p").textContent = message
    bar.classList.remove("d-none")
}

export const hideDownloadBar = () => {
    document.getElementById("download-bar").classList.add("d-none")
}
