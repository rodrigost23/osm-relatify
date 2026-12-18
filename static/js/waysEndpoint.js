import { map, openInOpenStreetMap } from "./map.js"
import { MAP } from "./mapStyle.js"
import { menuDivider, menuHtml, menuItem, menuNote, setMenuHeading } from "./mapMenu.js"
import { requestCalcBusRoute } from "./waysRoute.js"
import {
    isUTurnAllowed,
    isUTurnFromOsm,
    nearestWayEnd,
    refreshUTurnMarkers,
    toggleUTurn,
} from "./waysUTurn.js"
import { arrowSvg, getTravel, headingAt, refreshTravelMarkers, setTravel } from "./waysTravel.js"

let startMarker = null
let stopMarker = null
let popup = null

export let startWay = null
export let stopWay = null

export function processRelationEndpointData(fetchData) {
    if (fetchData) {
        if (fetchData.fetchMerge) {
            if (startWay && !fetchData.ways[startWay.id]) {
                setStartMarker(null)
                clearPopup()
            }

            if (stopWay && !fetchData.ways[stopWay.id]) {
                setStopMarker(null)
                clearPopup()
            }
        } else {
            setStartMarker(fetchData.startWay)
            setStopMarker(fetchData.stopWay)
        }
    } else {
        setStartMarker(null)
        setStopMarker(null)
        clearPopup()
    }
}

// a rounded square with a white rim: green with the start glyph, red with the finish flag
function createEndpointIcon(glyph, colour) {
    const size = 22

    return L.divIcon({
        className: "endpoint-icon",
        html: `<div style="width:${size}px;height:${size}px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:5px;border:2px solid #fff;background:${colour};color:#fff"><span class="material-symbols-outlined" style="font-size:14px" aria-hidden="true">${glyph}</span></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
    })
}

function onEndpointDataChanged() {
    requestCalcBusRoute()
}

function setStartMarker(way) {
    if (startMarker) {
        startMarker.removeFrom(map)
        startMarker = null
    }

    startWay = way

    if (startWay) {
        startMarker = L.marker(way.midpoint, {
            icon: createEndpointIcon("start", MAP.start),
            interactive: false,
            // in front of the unselected stops, as the selected ones are
            pane: "selectedStops",
        }).addTo(map)
    }

    onEndpointDataChanged()
}

function setStopMarker(way) {
    if (stopMarker) {
        stopMarker.removeFrom(map)
        stopMarker = null
    }

    stopWay = way

    if (stopWay) {
        stopMarker = L.marker(way.midpoint, {
            icon: createEndpointIcon("sports_score", MAP.end),
            interactive: false,
            pane: "selectedStops",
        }).addTo(map)
    }

    onEndpointDataChanged()
}

function clearPopup() {
    if (popup) {
        popup.removeFrom(map)
        popup = null
    }
}

export function showContextMenu(e, way) {
    clearPopup()

    // a U-turn belongs to one end of the way, so act on the end that was clicked
    const isStart = nearestWayEnd(way, e.latlng)
    // a turning circle in OSM already permits the turn; nothing for us to toggle
    const fromOsm = isUTurnFromOsm(way, isStart)
    const allowed = isUTurnAllowed(way, isStart)
    // turning around means leaving the way the direction it was entered from, so
    // there is nothing to toggle on a road that can only be driven one way
    const unusable = way.oneway

    let uTurnButton
    if (fromOsm) {
        uTurnButton = menuItem({
            id: "ep-u-turn",
            icon: "u_turn_left",
            label: "Turning circle",
            attrs: 'disabled title="This end is tagged highway=turning_circle in OpenStreetMap"',
        })
    } else if (unusable) {
        uTurnButton = menuItem({
            id: "ep-u-turn",
            icon: "u_turn_left",
            label: "No U-turn",
            attrs: 'disabled title="A oneway cannot be driven back the way it was entered"',
        })
    } else {
        uTurnButton = menuItem({
            id: "ep-u-turn",
            icon: "u_turn_left",
            label: allowed ? "Disallow U-turn" : "Allow U-turn",
        })
    }

    // Which way buses use this road, for settling which way round a loop goes. A oneway
    // already says, and a road cannot be made to go against it.
    const travel = getTravel(way)
    const heading = headingAt(way, e.latlng)
    const travelButton = (value, label, arrowHeading) =>
        menuItem({
            icon: arrowHeading === null ? '<span class="travel-either">⇅</span>' : arrowSvg(arrowHeading, 18),
            label,
            className: travel === value ? "is-active" : "",
            attrs: `data-travel="${value}"`,
            trailing: travel === value ? menuNote("✓", "is-done") : "",
        })
    const travelButtons = way.oneway
        ? ""
        : `${travelButton("forward", "Only this way", heading)}
           ${travelButton("backward", "Only this way", (heading + 180) % 360)}
           ${travel ? travelButton("", "Either way", null) : ""}`

    popup = L.popup(e.latlng, {
        content: menuHtml(
            "Way actions",
            `${menuItem({ id: "ep-set-start", icon: "start", label: "Set as start of route", className: "is-start" })}
             ${menuItem({ id: "ep-set-stop", icon: "sports_score", label: "Set as end of route", className: "is-end" })}
             ${uTurnButton}
             ${travelButtons}
             ${menuDivider}
             ${menuItem({ id: "ep-open-osm", icon: "open_in_new", label: "Inspect in OpenStreetMap" })}`,
        ),
        closeButton: false,
        className: "popup-menu",
        minWidth: 224,
        maxWidth: 320,
    }).openOn(map)

    setMenuHeading(popup.getElement(), `way ${way.id.split("_")[0]}`)

    // scoped to this popup: a menu closed a moment ago is still fading out with the
    // same ids, and a document-wide lookup would wire up its buttons instead
    const content = popup.getElement()
    const setStartButton = content.querySelector("#ep-set-start")
    const setStopButton = content.querySelector("#ep-set-stop")
    const openOsmButton = content.querySelector("#ep-open-osm")

    setStartButton.onclick = () => {
        setStartMarker(way)
        popup.close()
    }

    setStopButton.onclick = () => {
        setStopMarker(way)
        popup.close()
    }

    openOsmButton.onclick = () => {
        const id = way.id.split("_")[0]
        openInOpenStreetMap(`way/${id}`)
        popup.close()
    }

    for (const button of content.querySelectorAll("[data-travel]")) {
        button.onclick = () => {
            setTravel(way, button.dataset.travel || null)
            refreshTravelMarkers()
            requestCalcBusRoute()
            popup.close()
        }
    }

    if (!fromOsm && !unusable) {
        content.querySelector("#ep-u-turn").onclick = () => {
            toggleUTurn(way, isStart)
            refreshUTurnMarkers()
            requestCalcBusRoute()
            popup.close()
        }
    }
}
