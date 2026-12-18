// The map's colours and shapes, after the design's route inspector and stop inspector
// screens: neutral grey for what is not in the route, the route's own colour for the route,
// and Wayline blue for what is selected.
import { relationTags } from "./relationTagEditor.js"

export const MAP = {
    neutral: "#6B7280",
    selected: "#1D4ED8",
    candidate: "#003FB3",
    queued: "#0F766E",
    queuedFill: "#CCFBF1",
    start: "#17693F",
    end: "#B91C1C",
}

// The route's colour tag, as OSM carries it. A route without one keeps the orange the map
// has always drawn it in.
const FALLBACK_ROUTE_COLOUR = "#ff4500"

// the colour tag when it is one the map can draw, otherwise null
export function routeColourTag() {
    const colour = relationTags?.colour?.trim()
    return /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.test(colour ?? "") ? colour : null
}

export const routeColour = () => routeColourTag() ?? FALLBACK_ROUTE_COLOUR

// Platforms in the route follow the route's colour too; without one they keep the accent blue.
export const platformColour = () => routeColourTag() ?? MAP.selected

// black or white, whichever reads on a fill of this colour
export function readableOnColour(colour) {
    let hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(colour)?.[1]
    if (!hex) return "#fff"
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join("")

    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#0f172a" : "#fff"
}

// A deeper shade of a hex colour, for the arrowheads along the route.
export function darken(colour, factor = 0.52) {
    const match = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(colour)
    if (!match) return colour

    let hex = match[1]
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join("")

    const channel = (i) =>
        Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * factor)
            .toString(16)
            .padStart(2, "0")

    return `#${channel(0)}${channel(2)}${channel(4)}`
}

// the bus glyph the design's platform markers carry
export const BUS_PATH =
    "M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z"
