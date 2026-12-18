import {
    busStopData,
    processBusStopData,
    startReplacingMember,
    stopSummary,
    undecidedDisagreementStops,
} from "./busStopsLayer.js"
import {
    droppedMembers,
    processUnmatchedMembers,
    resolveMember,
    setUnmatchedChangedHandler,
    unresolvedMembers,
    wantedKind,
} from "./unmatchedMembers.js"
import { isNewStop, newStopCount, newStopsPayload } from "./busStopsNew.js"
import {
    completedStopAreaCount,
    newStopAreaCount,
    noteUploadedStopAreas,
    stopAreaCount,
    stopAreasKnown,
    stopAreasPayload,
} from "./stopAreas.js"
import { stopPositionCount, stopPositionsPayload } from "./stopPositions.js"
import { tagAdditionsPayload, tagChangeCount, tagChangeCounts } from "./naptanTagAdditions.js"
import {
    downloadHistoryData,
    processRelationDownloadTriggers,
} from "./downloadTriggers.js"
import {
    markRouteUploaded,
    renderMasterPicker,
    routeMasterTagsEdited,
    routeMasterTagsPayload,
    routeMasterViewId,
    setRouteEditHandler,
    setRouteMasterView,
} from "./masterPicker.js"
import { hideDownloadBar, imageryUsedPayload, map, resetImageryUsed, showDownloadBar } from "./map.js"
import {
    detachingRouteMasters,
    pendingRouteMaster,
    routeMasterChangeCount,
    routeMasterPayload,
} from "./routeMasters.js"
import {
    noteRouteTags,
    processRouteMasters,
    setRouteMasterChangeHandler,
    setRouteNavigationHandlers,
} from "./routeMastersView.js"
import { showMessage } from "./messageBox.js"
import {
    processRelationTags,
    relationTags,
    relationTagsOriginal,
    setRecalcHandler,
    setTagsChangedHandler,
    unloadRelationTags,
} from "./relationTagEditor.js"
import {
    createElementFromHTML,
    deflateCompress,
    escapeHtml,
    getBusCollectionName,
    osmIsLive,
    osmUrl,
} from "./utils.js"
import { processDrivingSide } from "./drivingSide.js"
import { processRelationEndpointData } from "./waysEndpoint.js"
import {
    processRelationWaysData,
    removeMembersList,
    waysData,
} from "./waysLayer.js"
import { clearRouteData, requestCalcBusRoute, routeData } from "./waysRoute.js"
import {
    ROLE_LABELS,
    isStopPlanSet,
    moveVisit,
    planFromRoute,
    removeVisit,
    resetStopPlan,
    serveAgain,
    setRole,
    setStopPlan,
    stopPlanPayload,
    visitId,
    visitsOutOfPlace,
} from "./stopPlan.js"

const busAnimationElement = document.getElementById("bus-animation")
const menuElement = document.getElementById("menu")
const loadRelationForm = document.getElementById("load-relation-form")
const loadRelationBtn = loadRelationForm.querySelector("button[type=submit]")
const relationIdInput = loadRelationForm.querySelector(
    "input[name=relation-id]",
)
const createRelationForm = document.getElementById("create-relation-form")
const createRelationBtn = createRelationForm.querySelector(".btn-create")
const routeTypeItems = createRelationForm.querySelectorAll("[data-route-type]")
// the menu sits in a scrolling panel, so it must not be clipped by it
new bootstrap.Dropdown(createRelationBtn, {
    popperConfig: (config) => ({ ...config, strategy: "fixed" }),
})
const duplicateRelationForm = document.getElementById("duplicate-relation-form")
const duplicateRelationBtn = duplicateRelationForm.querySelector("button[type=submit]")
// a duplicate starts from the id typed in the one field at the top of the panel
const duplicateIdInput = relationIdInput
const relationIdElements = document.querySelectorAll(".view .relation-id")
const relationUrlElements = document.querySelectorAll(".view .relation-url")
const editingLabel = document.querySelector("#view-edit .editing-label")
const editBackBtn = document.querySelector("#view-edit .btn-back")
const editReloadBtn = document.querySelector("#view-edit .btn-reload")
const editWarnings = document.getElementById("edit-warnings")
const editSubmitBtn = document.querySelector("#view-edit .btn-next")
const sumitBackBtn = document.querySelector("#view-submit .btn-back")
const routeSummary = document.getElementById("route-summary")
const routeSummaryPlan = document.getElementById("route-summary-plan")
const submitUploadBtn = document.querySelector("#view-submit .btn-upload")
const submitDownloadBtn = document.querySelector("#view-submit .btn-download")
const submitComment = document.getElementById("submit-comment")
const submitRouteTitle = document.getElementById("submit-route-title")

export let relationId = null

// a relation being created has no id until OSM assigns one on upload, so relationId
// stays null all the way through editing; this distinguishes that from "nothing loaded"
export let isCreating = false

// with no relation to read tags from, the server needs telling what kind of route this
// is on every /query, not just the first
export let newRouteType = null

// relationTagEditor.js cannot import the route module directly without closing an import cycle,
// so the dependency is registered from here instead. The call is wrapped rather than
// passed by reference so the binding is only read once the modules have finished loading.
setRecalcHandler(() => requestCalcBusRoute())

// A route master queued or undone is a change to the changeset without being a change to
// the route, so the warnings are rebuilt from the calculation already in hand rather than
// asking for another one.
// a route's siblings are found by its ref, so an edit to it makes whatever was found for
// the old one no longer an answer; looking again is the mapper's to ask for. A tag edit
// can also be the only change there is, which decides whether the route can be uploaded.
setTagsChangedHandler((tags) => {
    noteRouteTags(tags)
    updateRouteHeader()
    if (routeData !== null) processRouteWarnings(routeData)
})

// a variant listed beside the route being edited is as often the next thing to edit as
// it is something to go and look at
setRouteNavigationHandlers({
    editRoute: (id) => editRoute(id),
    showMaster: (id) => showMaster(id),
})

setRouteMasterChangeHandler(() => {
    if (routeData !== null) processRouteWarnings(routeData)
})

setUnmatchedChangedHandler(() => {
    if (routeData !== null) processRouteWarnings(routeData)
})

let activeView = "load"

const MODE_LABELS = { bus: "Bus", tram: "Tram", trolleybus: "Trolleybus" }
const routeBadge = document.querySelector("#view-edit .line-badge")
const routeModeLabel = document.querySelector("#view-edit .route-mode")

// white text on a dark line colour, dark on a light one
const readableOn = (colour) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(colour.trim())
    if (m === null) return null

    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(m[1].slice(i, i + 2), 16))

    return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#0f172a" : "#ffffff"
}

// The header names the route the way a mapper knows it: its line badge and where it goes.
// It follows the tags as they are typed, so it is always what would be uploaded.
const updateRouteHeader = () => {
    const known = relationId !== null
    const tags = relationTags ?? {}
    const ref = (tags.ref ?? "").trim()
    const from = (tags.from ?? "").trim()
    const to = (tags.to ?? "").trim()
    const name = (tags.name ?? "").trim()

    editingLabel.innerText =
        from && to ? `${from} → ${to}` : name || (known ? "Editing relation" : "Creating relation")

    // the review names the route as the line list does: its ref, then where it goes
    submitRouteTitle.textContent = ref ? `${ref}: ${editingLabel.innerText}` : editingLabel.innerText

    routeBadge.textContent = ref
    routeBadge.classList.toggle("d-none", ref === "")

    const colour = (tags.colour ?? "").trim()
    const text = readableOn(colour)
    routeBadge.style.backgroundColor = text === null ? "" : colour
    routeBadge.style.color = text ?? ""

    const mode = MODE_LABELS[tags.route] ?? MODE_LABELS[newRouteType]
    routeModeLabel.textContent = mode ? `· ${mode}` : ""

    // the line the stops hang from is drawn in the route's own colour
    routeSummary.style.setProperty("--route-colour", text === null ? "" : colour)
}

const showRelationIdentity = () => {
    const known = relationId !== null

    updateRouteHeader()

    for (const element of relationIdElements) {
        element.innerText = known ? `${relationId}` : ""
        element.parentElement.classList.toggle("d-none", !known)
    }

    for (const element of relationUrlElements) {
        element.href = known
            ? `${osmUrl}/relation/${relationId}`
            : "#"
        element.classList.toggle("d-none", !known)
    }
}

const switchView = (name) => {
    const className = `view-${name}`

    for (const view of document.querySelectorAll(".view")) {
        if (view.id === className) view.classList.remove("d-none")
        else view.classList.add("d-none")
    }

    activeView = name
}

// Stops, then tags: the two halves of the route that are edited in the panel
const inspectorTabs = [...document.querySelectorAll("#view-edit .inspector-tab")]
const stopsCount = document.getElementById("stops-count")

const selectInspectorTab = (tab, focus = false) => {
    for (const other of inspectorTabs) {
        const selected = other === tab
        other.setAttribute("aria-selected", String(selected))
        other.tabIndex = selected ? 0 : -1
        document.getElementById(other.getAttribute("aria-controls")).hidden = !selected
    }

    if (focus) tab.focus()
}

for (const [index, tab] of inspectorTabs.entries()) {
    tab.addEventListener("click", () => selectInspectorTab(tab))
    tab.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
        let next = null

        if (step !== undefined) next = (index + step + inspectorTabs.length) % inspectorTabs.length
        else if (e.key === "Home") next = 0
        else if (e.key === "End") next = inspectorTabs.length - 1
        if (next === null) return

        e.preventDefault()
        selectInspectorTab(inspectorTabs[next], true)
    })
}

relationIdInput.focus()

// Which of the start screen's buttons is working, if any. While one is, the others are off:
// two downloads at once would fight over the same panel. Load and Duplicate both start from
// the id in the one field, so neither does anything while it is empty.
let entryBusy = null

const syncEntryButtons = () => {
    const empty = relationIdInput.value === ""

    relationIdInput.disabled = entryBusy !== null
    loadRelationBtn.disabled = entryBusy === null ? empty : entryBusy !== "load"
    duplicateRelationBtn.disabled = entryBusy === null ? empty : entryBusy !== "duplicate"
    // the button that is working is shown busy and ignores clicks; the rest are off
    createRelationBtn.disabled = entryBusy !== null && entryBusy !== "create"
}

// the label stays in place, hidden under the spinner, so a button never changes size
const setEntryBusy = (kind, busy) => {
    entryBusy = busy ? kind : null

    for (const [name, button] of [
        ["load", loadRelationBtn],
        ["duplicate", duplicateRelationBtn],
        ["create", createRelationBtn],
    ]) {
        button.classList.toggle("is-loading", busy && kind === name)
        button.setAttribute("aria-busy", String(busy && kind === name))
    }

    syncEntryButtons()
}

relationIdInput.addEventListener("input", (e) => {
    const match = relationIdInput.value.match(/\d+/)
    e.target.value = match !== null ? match[0] : ""
    syncEntryButtons()
})

syncEntryButtons()

// Loads a relation by id. A route is opened for editing; a route master is not the thing
// that gets edited, so its variants are listed for one to be picked instead.
const loadRelation = (id, setBusy) => {
    relationId = id
    isCreating = false
    newRouteType = null
    showRelationIdentity()
    setBusy(true)
    // a download takes seconds, and the button that started it is not always in view
    showDownloadBar(`Loading relation #${id}...`)

    return fetch("/query", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            relationId: relationId,
        }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                showMessage(
                    "danger",
                    `❌ Relation load failed - ${resp.status}`,
                    await resp.text(),
                )
                return
            }

            return resp.json()
        })
        .then((data) => {
            if (!data) return

            if (data.kind === "route_master") {
                // nothing is loaded for a master itself, so the id it was given is not
                // the relation being edited
                relationId = null
                showRelationIdentity()
                setRouteMasterView(data)
                showMasterPicker()
                return
            }

            processFetchRelationData(data)
        })
        .catch((error) => {
            console.error(error)
            showMessage("danger", "❌ Relation load failed", error)
        })
        .finally(() => {
            hideDownloadBar()
            setBusy(false)
        })
}

const setLoadButtonBusy = (busy) => setEntryBusy("load", busy)

loadRelationForm.addEventListener("submit", (e) => {
    e.preventDefault()

    if (entryBusy !== null || relationIdInput.value === "") return

    loadRelation(Number.parseInt(relationIdInput.value), setLoadButtonBusy)
})

const showMasterPicker = () => {
    renderMasterPicker()
    switchView("master")
}

// Everything queued for the route being edited, which leaving it would throw away. The
// picker makes hopping between variants easy, and losing an afternoon's work to a stray
// click with it.
const hasPendingChanges = () =>
    newStopCount() > 0 ||
    stopPositionCount() > 0 ||
    tagChangeCount() > 0 ||
    stopAreaCount() > 0 ||
    routeMasterChangeCount() > 0 ||
    relationTagsEdited() ||
    routeMembersEdited()

const relationTagsEdited = () => {
    if (relationTags === null || relationTagsOriginal === null) return false

    const keys = new Set([...Object.keys(relationTags), ...Object.keys(relationTagsOriginal)])
    return [...keys].some((key) => (relationTags[key] ?? "") !== (relationTagsOriginal[key] ?? ""))
}

// The calculation says so itself: a route whose members match the relation warns that
// nothing about it changed, and one that has been edited does not.
const routeMembersEdited = () => {
    if (routeData === null) return false
    if (isCreating) return true

    return !routeData.warnings.some((warning) => warning.severity === 10)
}

const confirmLeavingRoute = () =>
    !hasPendingChanges() ||
    window.confirm("This route has changes that have not been uploaded. Leave and lose them?")


// Starts a relation that exists nowhere but here until it is uploaded, either from
// nothing or as a copy of an existing route. Both lock the start screen while the first
// download runs, which the caller does through setBusy.
const startNewRoute = (body, setBusy, failure, onStarted) => {
    relationId = null
    isCreating = true
    newRouteType = body.routeType ?? null
    showRelationIdentity()

    setBusy(true)
    showDownloadBar("Downloading map data...")

    fetch("/query", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ relationId: null, ...body }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                isCreating = false
                showMessage("danger", `❌ ${failure} - ${resp.status}`, await resp.text())
                return
            }

            return resp.json()
        })
        .then((data) => {
            if (!data) return

            // every later download is told the route type, as for any relation being
            // created; a copy takes its source's, and the server reads trolleybus as bus
            newRouteType ??= data.tags[data.tags.type] === "tram" ? "tram" : "bus"

            processFetchRelationData(data)
            onStarted(data)
        })
        .catch((error) => {
            isCreating = false
            console.error(error)
            showMessage("danger", `❌ ${failure}`, error)
        })
        .finally(() => {
            hideDownloadBar()
            setBusy(false)
        })
}

// New route opens a menu; choosing a kind of route starts it
const createNewRoute = (routeType) => {
    if (entryBusy !== null) return

    // there is no relation to seed a download area from, so the visible map is it
    const bounds = map.getBounds()

    const setBusy = (busy) => setEntryBusy("create", busy)

    startNewRoute(
        {
            routeType,
            bounds: [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()],
        },
        setBusy,
        "Could not start a new relation",
        () =>
            showMessage(
                "info",
                "🆕 New route started",
                "Click the ways the route follows, then right-click one to set <b>START</b> and another to set <b>END</b>. " +
                    "Fill in <b>name</b>, <b>ref</b>, <b>from</b> and <b>to</b> in the tag table before uploading." +
                    (routeType === "bus"
                        ? "<br><br>A stop missing from the map? Right-click where it is to add it."
                        : ""),
            ),
    )
}

routeTypeItems.forEach((item) =>
    item.addEventListener("click", () => createNewRoute(item.dataset.routeType)),
)

duplicateIdInput.addEventListener("input", (e) => {
    const match = duplicateIdInput.value.match(/\d+/)
    e.target.value = match !== null ? match[0] : ""
})

// One of many variants of a line is mostly the same ways and stops as the others, so
// it is quicker to start from one of them and change what differs than from nothing.
duplicateRelationForm.addEventListener("submit", (e) => {
    e.preventDefault()

    if (entryBusy !== null) return

    const sourceId = Number.parseInt(duplicateIdInput.value)

    // the field is shared with Load, so nothing in it is for the user to fix, not the form
    if (Number.isNaN(sourceId)) {
        duplicateIdInput.focus()
        return
    }

    const setBusy = (busy) => setEntryBusy("duplicate", busy)

    startNewRoute({ duplicateFrom: sourceId }, setBusy, "Could not duplicate the relation", () =>
        showMessage(
            "info",
            "📋 Route duplicated",
            `This is a <b>new route</b> copied from relation ` +
                `<a href="${osmUrl}/relation/${sourceId}" target="_blank">#${sourceId}</a>, which is left as it is. ` +
                "Change the ways, stops and endpoints that differ, and update <b>name</b>, <b>from</b>, <b>via</b> " +
                "and <b>to</b> in the tag table before uploading.",
        ),
    )
})

export const processFetchRelationData = (data) => {
    processRelationTags(data)
    // a route freshly loaded has not been checked yet
    summaryCheckedIndex = -1
    switchView("edit")

    // order is important here
    processDrivingSide(data)
    processRelationEndpointData(data)
    processRelationWaysData(data)

    // order is not important here
    processRelationDownloadTriggers(data)
    processBusStopData(data)
    processUnmatchedMembers(data)
    processRouteMasters(data, { relationId, isCreating })
}

// The button is always there at the foot of the panel; something to fix only switches it off
const setSubmitBlocked = (blocked) => {
    editSubmitBtn.disabled = blocked
    editSubmitBtn.title = blocked ? "Fix the issues above before reviewing the upload" : ""
}

const editErrors = document.getElementById("edit-errors")
const missingMembers = document.getElementById("route-missing")
const stopsTab = document.getElementById("tab-stops")

const zoomTo = (latLng) => {
    if (latLng) map.setView(latLng, 19)
}

const stopLatLng = (stopId) => {
    const stop = busStopData?.find(
        (c) => (c.platform && c.platform.id === stopId) || (c.stop && c.stop.id === stopId),
    )

    return stop ? (stop.platform?.latLng ?? stop.stop?.latLng ?? null) : null
}

// What a blocking issue says, and where it leads: every one is shown in the single bar above
// the tabs, which goes to the first. An issue with more to offer than looking at it has the
// rest as small buttons beside the bar.
const serverError = (warning) => {
    if (warning.message === "Some ways are not used") {
        return {
            text: warning.message,
            go: () => {
                const way = waysData[warning.extra[0]]
                if (way) map.setView(way.midpoint, 19)
            },
            actions: [{ label: "Deselect all", run: () => removeMembersList(warning.extra) }],
        }
    }

    if (warning.message === "Some stops are not reached")
        return { text: warning.message, go: () => zoomTo(stopLatLng(warning.extra[0])), actions: [] }

    return { text: warning.message, go: null, actions: [] }
}

const memberProblem = (member) => {
    const what = `${member.type}/${member.id}`

    return member.reason === "wrong_role"
        ? `${what} is ${member.description || "a different kind of element"}, not a ${wantedKind(member)}`
        : `Missing ${what} (${wantedKind(member)})`
}

// The bar: one clickable line saying how many errors there are and what the first is
const renderErrorBar = (errors) => {
    editErrors.replaceChildren()
    editErrors.classList.toggle("d-none", errors.length === 0)
    stopsTab.classList.toggle("has-error", errors.some((error) => error.member))
    if (errors.length === 0) return

    const [first] = errors
    const bar = document.createElement("div")
    bar.className = "error-bar"
    bar.setAttribute("role", "alert")

    const main = document.createElement(first.go ? "button" : "div")
    main.className = "error-bar-main"
    if (first.go) {
        main.type = "button"
        main.onclick = first.go
        main.setAttribute("aria-label", `${errors.length === 1 ? "1 error" : `${errors.length} errors`}: ${first.text}`)
    }

    const text = document.createElement("span")
    text.className = "error-bar-text"
    text.append(`${errors.length === 1 ? "1 error" : `${errors.length} errors`} · ${first.text}`)
    main.appendChild(text)

    if (first.go) {
        const chevron = document.createElement("span")
        chevron.className = "material-symbols-outlined"
        chevron.setAttribute("aria-hidden", "true")
        chevron.textContent = "chevron_right"
        main.appendChild(chevron)
    }

    bar.appendChild(main)

    for (const action of first.actions) {
        const button = document.createElement("button")
        button.type = "button"
        button.className = "error-bar-action"
        button.textContent = action.label
        button.onclick = action.run
        bar.appendChild(button)
    }

    editErrors.appendChild(bar)
}

// A member of the relation that nothing loaded stands for: a row in the stops, in red, with
// what to do about it
const renderMissingMember = (member) => {
    const row = document.createElement("div")
    row.className = "route-summary-item missing-member"
    row.dataset.member = `${member.type}/${member.id}`

    const name = member.name || `${member.type}/${member.id}`
    const kind = wantedKind(member)
    const detail =
        member.reason === "wrong_role"
            ? `${kind} · ${member.type}/${member.id} is ${member.description || "a different kind of element"}`
            : `${kind} · ${member.type}/${member.id} not in map data`

    const spine = document.createElement("div")
    spine.className = "stop-spine"
    const mark = document.createElement("span")
    mark.className = "stop-number missing-mark"
    mark.title = "Missing member"
    mark.textContent = "!"
    spine.appendChild(mark)

    const content = document.createElement("div")
    content.className = "stop-content missing-content"

    const text = document.createElement("div")
    text.className = "missing-text"
    const title = document.createElement("span")
    title.className = "missing-name"
    title.textContent = name
    const sub = document.createElement("span")
    sub.className = "missing-detail"
    sub.textContent = detail
    text.append(title, sub)

    const head = document.createElement("div")
    head.className = "missing-head"
    head.appendChild(text)

    if (member.latLng) {
        const zoom = document.createElement("button")
        zoom.type = "button"
        zoom.className = "stop-info-zoom"
        zoom.title = "Zoom to last known position"
        zoom.setAttribute("aria-label", "Zoom to last known position")
        zoom.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">my_location</span>'
        zoom.onclick = () => zoomTo(member.latLng)
        head.appendChild(zoom)
    }

    const actions = document.createElement("div")
    actions.className = "missing-actions"

    const replace = document.createElement("button")
    replace.type = "button"
    replace.className = "missing-replace"
    replace.textContent = "Replace"
    replace.onclick = () => {
        zoomTo(member.latLng)
        startReplacingMember(member)
    }

    const remove = document.createElement("button")
    remove.type = "button"
    remove.className = "missing-remove"
    remove.textContent = "Remove"
    remove.onclick = () => resolveMember(member, "removed")

    actions.append(replace, remove)
    content.append(head, actions)
    row.append(spine, content)
    return row
}

// the bar leads here: the Stops tab, at the row, with its first action ready
const goToMissingMember = (member) => () => {
    selectInspectorTab(inspectorTabs[0])

    const row = [...missingMembers.children].find((r) => r.dataset.member === `${member.type}/${member.id}`)
    row?.scrollIntoView({ block: "center", behavior: "smooth" })
    row?.querySelector(".missing-replace")?.focus({ preventScroll: true })
}

export const processRouteWarnings = (data) => {
    // until the route has been checked there is nothing to review
    setSubmitBlocked(true)

    editWarnings.innerHTML = ""
    const errors = []
    let highestSeverityLevel = 0

    for (const warning of data.warnings) {
        // the relation's members are untouched, but the changeset still has its tags or
        // stop tags to change, or a route master to put it in
        if (
            warning.severity === 10 &&
            (relationTagsEdited() || tagChangeCount() > 0 || stopAreaCount() > 0 || routeMasterChangeCount() > 0)
        )
            continue

        const severityLevel = warning.severity
        const severityText = {
            0: "LOW",
            1: "HIGH",
            10: "UNCHANGED",
        }[severityLevel]

        highestSeverityLevel = Math.max(highestSeverityLevel, severityLevel)

        // what blocks the upload is one line in the bar, not a banner of its own
        if (severityLevel === 1) {
            errors.push(serverError(warning))
            continue
        }

        if (
            warning.message === "Some stops are far away" ||
            warning.message === "Some stops are inactive in NaPTAN" ||
            warning.message === "Some stops serve the other direction"
        ) {
            const child = createElementFromHTML(`
            <div class="warning warning-${severityText}">
                <div class="warning-message">${warning.message}</div>
                <div class="btn-group-vertical ms-2">
                    <button class="btn primary btn-primary">Show me</button>
                </div>
            </div>`)

            child.querySelector("button.primary").onclick = () => {
                // show me
                const stopId = warning.extra[0]
                const stop = busStopData.find(
                    (c) =>
                        (c.platform && c.platform.id === stopId) ||
                        (c.stop && c.stop.id === stopId),
                )

                if (stop)
                    if (stop.platform) map.setView(stop.platform.latLng, 19)
                    else map.setView(stop.stop.latLng, 19)
            }

            editWarnings.appendChild(child)
        } else {
            editWarnings.appendChild(
                createElementFromHTML(`
            <div class="warning warning-${severityText}">
                <div class="warning-message">${warning.message}</div>
            </div>`),
            )
        }
    }

    // A stop NaPTAN disagrees with is a decision for the mapper, not something to guess
    // at, so it holds the upload until every one has been answered one way or the other.
    const undecided = undecidedDisagreementStops()

    if (undecided.length) {
        highestSeverityLevel = Math.max(highestSeverityLevel, 1)

        errors.push({
            text:
                undecided.length === 1
                    ? "A stop disagrees with NaPTAN"
                    : `${undecided.length} stops disagree with NaPTAN`,
            go: () => zoomTo(undecided[0].latLng),
            actions: [],
        })
    }

    // A member of the relation that nothing loaded stands for, or whose role and tags
    // disagree, is lost or rewritten on upload. Each is replaced by a stop the mapper
    // picks, or let go knowingly, so none goes without being seen.
    const unresolved = unresolvedMembers()
    const dropped = droppedMembers()

    // each is a row among the stops, and a line in the bar
    missingMembers.replaceChildren(...unresolved.map(renderMissingMember))

    for (const member of unresolved) {
        highestSeverityLevel = Math.max(highestSeverityLevel, 1)
        errors.push({ text: memberProblem(member), go: goToMissingMember(member), actions: [], member })
    }

    renderErrorBar(errors)

    if (dropped.length) {
        const list = dropped.map((m) => `${m.type}/${m.id}`).join(", ")

        editWarnings.appendChild(
            createElementFromHTML(`
        <div class="warning warning-LOW">
            <div class="warning-message">
                ${dropped.length === 1 ? "A member" : `${dropped.length} members`} will be removed
                from the relation: ${list}.
            </div>
        </div>`),
        )
    }

    // Stop areas are looked up by a second Overpass query, and one that fails leaves the
    // application unable to tell a place that has no stop area from one it simply could
    // not ask about. It stops offering them rather than offer to create a second
    // relation beside the one the stops are already in, and says so here.
    const areasUnknown = busStopData !== null && !stopAreasKnown()

    if (areasUnknown) {
        editWarnings.appendChild(
            createElementFromHTML(`
        <div class="warning warning-LOW">
            <div class="warning-message">
                Overpass could not say which stop areas these stops are already in, so none are
                offered. Reload the relation to try again.
            </div>
        </div>`),
        )
    }

    setSubmitBlocked(highestSeverityLevel !== 0)

    // A change made from the summary (a stop area added to a stop zoomed to, say) keeps
    // the summary open, unless it left the route with something to fix first.
    if (activeView === "submit") {
        if (highestSeverityLevel === 0) submitComment.placeholder = makeDefaultComment()
        else switchView("edit")
    }
}

// Everything belonging to the route being edited. The master it was picked from is not
// part of that: going back to the list is not leaving it.
const unloadRoute = () => {
    processDrivingSide(null)
    processRelationEndpointData(null)
    processRelationWaysData(null)
    processRelationDownloadTriggers(null)
    processBusStopData(null)
    processUnmatchedMembers(null)
    processRouteMasters(null)
    unloadRelationTags()
    submitComment.value = ""
    summaryCheckedIndex = -1
    stopsCount.textContent = ""
    editErrors.replaceChildren()
    editErrors.classList.add("d-none")
    missingMembers.replaceChildren()
    editWarnings.replaceChildren()
    stopsTab.classList.remove("has-error")
    selectInspectorTab(inspectorTabs[0])

    relationId = null
    isCreating = false
    newRouteType = null
    resetStopPlan()
    clearRouteData()
}

const unload = () => {
    unloadRoute()
    setRouteMasterView(null)
    switchView("load")
}

editBackBtn.onclick = () => {
    if (!confirmLeavingRoute()) return

    // back where the route was picked, when it was picked rather than typed in
    if (routeMasterViewId() !== null) {
        unloadRoute()
        showMasterPicker()
        return
    }

    unload()
}

const masterBackBtn = document.querySelector("#view-master .btn-master-back")
const masterReloadBtn = document.querySelector("#view-master .btn-master-reload")

masterBackBtn.onclick = () => {
    if (!confirmLeavingMaster()) return

    setRouteMasterView(null)
    unload()
}

const masterComment = document.getElementById("master-comment")
const masterUploadBtn = document.getElementById("master-upload")
const masterDownloadBtn = document.getElementById("master-download")

const confirmLeavingMaster = () =>
    !routeMasterTagsEdited() ||
    window.confirm("This route master has tag changes that have not been uploaded. Leave and lose them?")

// The master's own tags go up as a changeset of their own: edited from the list of a
// line's variants, there is no route being edited to carry them along.
const sendRouteMasterTags = (path, onDone) => {
    const payload = routeMasterTagsPayload()
    if (payload === null) return

    masterUploadBtn.disabled = true
    masterDownloadBtn.disabled = true

    fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, comment: masterComment.value }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                showMessage("danger", `❌ Upload failed - ${resp.status}`, await resp.text())
                return
            }

            return onDone(resp)
        })
        .catch((error) => {
            console.error(error)
            showMessage("danger", "❌ Upload failed", error)
        })
        .finally(() => {
            masterUploadBtn.disabled = false
            masterDownloadBtn.disabled = false
        })
}

masterUploadBtn.onclick = () =>
    sendRouteMasterTags("/upload_route_master", async (resp) => {
        const data = await resp.json()

        if (!data.ok) {
            showMessage("danger", `❌ Upload failed - ${data.error_code}`, data.error_message)
            return
        }

        showMessage(
            "success",
            "✅ Upload successful",
            `The changeset <a href="${osmUrl}/changeset/${data.changeset_id}" target="_blank">${data.changeset_id}</a> has been uploaded.`,
        )

        // loaded again so the list shows what was just uploaded, not what it replaced
        masterComment.value = ""
        masterReloadBtn.click()
    })

masterDownloadBtn.onclick = () =>
    sendRouteMasterTags("/download_route_master_change", async (resp) => {
        const a = document.createElement("a")
        a.href = URL.createObjectURL(await resp.blob())
        a.download = `relatify_master_${routeMasterViewId()}_${new Date().toISOString().replace(/:/g, "_")}.osc`
        a.click()
    })

masterReloadBtn.onclick = () => {
    const id = routeMasterViewId()
    if (id === null) return

    loadRelation(id, (busy) => {
        masterBackBtn.disabled = busy
        masterReloadBtn.disabled = busy
        masterReloadBtn.classList.toggle("is-loading", busy)
    })
}

// picking a variant loads it the way any route is loaded
setRouteEditHandler((id) => editRoute(id))

// Loading one relation in place of another, from wherever it was named: a variant picked
// out of the master's list, one listed beside the route being edited, or the master of
// the route being edited.
// the placeholder ids of the stops and stop positions this upload creates
const createdPlaceholders = () =>
    new Set([...newStopsPayload(), ...stopPositionsPayload()].map((element) => element.id))

function editRoute(id) {
    if (!confirmLeavingRoute() || !confirmLeavingMaster()) return

    loadRelation(id, (busy) => {
        for (const button of document.querySelectorAll("#master-routes button, .route-master-routes button"))
            button.disabled = busy
    })
}

function showMaster(id) {
    if (!confirmLeavingRoute()) return

    loadRelation(id, (busy) => {
        for (const button of document.querySelectorAll(".route-master-actions button")) button.disabled = busy
    })
}

editReloadBtn.onclick = async () => {
    editBackBtn.disabled = true
    editReloadBtn.disabled = true

    editReloadBtn.classList.add("is-loading")
    showDownloadBar("Reloading map data...")

    fetch("/query", {
        method: "POST",
        headers: {
            "Content-Encoding": "deflate",
            "Content-Type": "application/json",
        },
        body: await deflateCompress({
            relationId: relationId,
            routeType: newRouteType,
            downloadHistory: downloadHistoryData,
            downloadTargets: [],
            reload: true,
        }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                showMessage(
                    "danger",
                    `❌ Relation reload failed - ${resp.status}`,
                    await resp.text(),
                )
                return
            }

            return resp.json()
        })
        .then((data) => {
            processFetchRelationData(data)
        })
        .catch((error) => {
            console.error(error)
            showMessage("danger", "❌ Relation reload failed", error)
        })
        .finally(() => {
            hideDownloadBar()
            editReloadBtn.classList.remove("is-loading")

            editBackBtn.disabled = false
            editReloadBtn.disabled = false
        })
}

// mirrors make_comment() in main.py purely to show what will be used when the field is
// left blank; the server generates the comment it actually uploads
const makeDefaultComment = () => {
    const plural = (count) => (count !== 1 ? "s" : "")
    const stopCount = newStopCount()
    const positionCount = stopPositionCount()
    const tagCounts = tagChangeCounts()
    const added = stopCount ? `; added ${stopCount} bus stop${plural(stopCount)}` : ""
    const positions = positionCount
        ? `; added ${positionCount} stop position${plural(positionCount)}`
        : ""
    const newAreas = newStopAreaCount()
    const doneAreas = completedStopAreaCount()
    const areas =
        (newAreas ? `; added ${newAreas} stop area${plural(newAreas)}` : "") +
        (doneAreas ? `; completed ${doneAreas} stop area${plural(doneAreas)}` : "")
    const tagged =
        (tagCounts.edited ? `; edited ${tagCounts.edited} bus stop${plural(tagCounts.edited)}` : "") +
        (tagCounts.naptan ? `; added NaPTAN tags to ${tagCounts.naptan} bus stop${plural(tagCounts.naptan)}` : "") +
        (tagCounts.platform
            ? `; added platform tags to ${tagCounts.platform} bus stop${plural(tagCounts.platform)}`
            : "")
    const pendingMaster = pendingRouteMaster()
    const master = !pendingMaster
        ? ""
        : pendingMaster.id === null
          ? "; created route master"
          : `; added to route master #${pendingMaster.id}`
    const detachedCount = detachingRouteMasters().length
    const detached = detachedCount
        ? `; removed from ${detachedCount} route master${plural(detachedCount)}`
        : ""
    return makeRouteComment() + added + positions + areas + tagged + master + detached
}

const makeRouteComment = () => {
    const name = (relationTags.name ?? "").trim()
    let ref = (relationTags.ref ?? "").trim()

    // only include ref if it's not already in the name
    if (ref && name.includes(ref)) ref = ""

    const verb = relationId !== null ? "Updated" : "Created"
    const described = name && ref ? `${ref} ${name}` : name || ref

    if (relationId === null)
        return described ? `${verb} route: ${described}` : `${verb} route`
    if (described) return `${verb} route: ${described}, #${relationId}`
    return `${verb} route #${relationId}`
}

editSubmitBtn.onclick = () => {
    // tags may have changed since the last visit to this view
    submitComment.placeholder = makeDefaultComment()
    switchView("submit")
}

const styleStopName = (name) => {
    return name.replace(/^(?:\d+)|(?:\d+)$/, (match) => {
        return match
            .split("")
            .map((d) => `<span class="digit digit-${d}">${d}</span>`)
            .join("")
    })
}

const summaryLink = (className, title, href, letter) =>
    `<a class="${className}"
        title="${escapeHtml(title)}" href="${href}" target="_blank">${letter}</a>`

function stopAreaLetter(area) {
    if (!area) return `<span class="stop-info-area stop-badge stop-badge-absent" title="No stop area">A</span>`

    const title = area.queued
        ? `Joins the stop area “${area.name}” when you upload`
        : `In the stop area “${area.name}”`

    if (area.id === null)
        return `<span class="stop-info-area stop-badge" title="${escapeHtml(title)}">A</span>`

    return summaryLink(
        "stop-info-area stop-badge",
        title,
        `https://www.openstreetmap.org/relation/${area.id}`,
        "A",
    )
}

// Checking a stop on the wrong side of the road is the point of the list, and the map is
// already showing the route, so the check is one click away.
const zoomButton = () =>
    `<button type="button" class="stop-info-zoom" aria-label="Zoom to this stop" title="Zoom to stop">
        <span class="material-symbols-outlined" aria-hidden="true">my_location</span>
    </button>`

function naptanLetter(code) {
    if (code === null) return ""

    const title = code ? `Matches NaPTAN stop ${code}` : "Matches a NaPTAN stop by name"
    return `<span class="stop-info-naptan" title="${escapeHtml(title)}">N</span>`
}

// how far down the stops the mapper has ticked, kept while a change made to them rebuilds
// the list
let summaryCheckedIndex = -1

// A tick covers every stop up to the one clicked, so the list reads as how far the check
// has got; clicking the last ticked stop again takes its tick back.
const applySummaryChecks = () => {
    const items = routeSummary.querySelectorAll(".route-summary-item")

    for (const [index, item] of items.entries()) {
        const checked = index <= summaryCheckedIndex
        const number = item.querySelector(".stop-number")
        const name = item.dataset.stopName

        item.classList.toggle("route-summary-item-checked", checked)
        number.setAttribute("aria-pressed", String(checked))
        number.setAttribute(
            "aria-label",
            checked ? `Stop ${index + 1} ${name} checked off` : `Tick off through stop ${index + 1} ${name}`,
        )
        number.innerHTML = checked
            ? '<span class="material-symbols-outlined" aria-hidden="true">check</span>'
            : String(index + 1)
    }
}

const ROLE_BADGES = {
    entry_only: { icon: "login", title: "Board only" },
    exit_only: { icon: "logout", title: "Exit only" },
}

const stopMenu = (role, effectiveRole, repeated, first, last, heading) => {
    // the chosen passenger option is set in the action colour with a check, as in the design
    const roleItem = (value, label) => {
        const chosen = role === value
        return `<li role="none"><button type="button" role="menuitemradio" aria-checked="${chosen}"
            class="dropdown-item stop-menu-choice${chosen ? " active" : ""}" data-role="${value}">
            <span>${label}</span>${
                chosen ? '<span class="material-symbols-outlined" aria-hidden="true">check</span>' : ""
            }</button></li>`
    }

    const actionItem = (action, label, shown = true, { danger = false, icon = "" } = {}) =>
        shown
            ? `<li role="none"><button type="button" role="menuitem"
                class="dropdown-item stop-menu-action${danger ? " is-danger" : ""}" data-action="${action}">${
                    icon ? `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span>` : ""
                }<span>${label}</span></button></li>`
            : ""

    return `
            <li role="none" class="stop-menu-heading">${heading}</li>
            ${roleItem("auto", role === "auto" ? `Automatic <span class="stop-menu-hint">(${ROLE_LABELS[effectiveRole].toLowerCase()})</span>` : "Automatic")}
            ${roleItem("both", ROLE_LABELS.both)}
            ${roleItem("entry_only", ROLE_LABELS.entry_only)}
            ${roleItem("exit_only", ROLE_LABELS.exit_only)}
            <li role="none"><hr class="dropdown-divider"></li>
            ${actionItem("up", "Move up", !first, { icon: "arrow_upward" })}
            ${actionItem("down", "Move down", !last, { icon: "arrow_downward" })}
            ${actionItem("again", "Serve again", true, { icon: "repeat" })}
            ${actionItem("remove", "Remove this visit", repeated, { danger: true, icon: "delete_outline" })}`
}

// The row's actions are one menu, opened where the row is right-clicked (or with the menu key
// on a focused control in it) rather than a button on every row.
let openStopMenuEl = null
let openStopMenuRow = null
let reopenFocus = null

const closeStopMenu = () => {
    if (!openStopMenuEl) return

    openStopMenuEl.remove()
    openStopMenuRow?.classList.remove("route-summary-item-menu")
    reopenFocus?.focus({ preventScroll: true })
    openStopMenuEl = openStopMenuRow = reopenFocus = null
}

const openStopMenu = (e, row, html, { onRole, onAction }, anchor = null) => {
    // a link keeps the browser's own menu, to open it in a new tab
    if (e.target.closest("a")) return

    e.preventDefault()
    e.stopPropagation()
    closeStopMenu()

    const menu = document.createElement("ul")
    menu.className = "dropdown-menu show stop-menu stop-context-menu"
    menu.setAttribute("role", "menu")
    menu.setAttribute("aria-label", "Stop list row actions")
    menu.innerHTML = html

    for (const button of menu.querySelectorAll("[data-role]"))
        button.onclick = () => {
            closeStopMenu()
            onRole(button.dataset.role)
        }

    for (const button of menu.querySelectorAll("[data-action]"))
        button.onclick = () => {
            closeStopMenu()
            onAction(button.dataset.action)
        }

    document.body.appendChild(menu)

    // from the keyboard there is no pointer, so it opens by the row, and closing it hands the
    // focus back
    const fromKeyboard = anchor !== null || (e.clientX === 0 && e.clientY === 0)
    const rect = (anchor ?? row).getBoundingClientRect()
    const edge = 8
    // the button that opened it has the menu hang from its right edge; otherwise, by the row
    const x = anchor ? rect.right - menu.offsetWidth : fromKeyboard ? rect.left + 40 : e.clientX
    const y = anchor ? rect.bottom + 4 : fromKeyboard ? rect.bottom : e.clientY

    menu.style.left = `${Math.max(edge, Math.min(x, window.innerWidth - menu.offsetWidth - edge))}px`
    menu.style.top = `${Math.max(edge, Math.min(y, window.innerHeight - menu.offsetHeight - edge))}px`

    row.classList.add("route-summary-item-menu")
    openStopMenuEl = menu
    openStopMenuRow = row
    reopenFocus = fromKeyboard ? document.activeElement : null
    menu.querySelector("button")?.focus({ preventScroll: true })
}

document.addEventListener(
    "pointerdown",
    (e) => {
        if (openStopMenuEl && !openStopMenuEl.contains(e.target)) closeStopMenu()
    },
    true,
)
document.addEventListener("scroll", () => closeStopMenu(), true)
window.addEventListener("resize", closeStopMenu)
window.addEventListener("blur", closeStopMenu)
document.addEventListener("keydown", (e) => {
    if (!openStopMenuEl) return

    const items = [...openStopMenuEl.querySelectorAll("button")]
    const at = items.indexOf(document.activeElement)

    if (e.key === "Escape" || e.key === "Tab") {
        if (e.key === "Escape") e.preventDefault()
        closeStopMenu()
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        const step = e.key === "ArrowDown" ? 1 : -1
        items[(at + step + items.length) % items.length].focus()
    } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault()
        items[e.key === "Home" ? 0 : items.length - 1].focus()
    }
})

// A change to the plan only shows once the route has been worked out again, which can
// take a couple of seconds; the summary is greyed out until then.
const applyStopPlan = (plan) => {
    setStopPlan(plan)
    routeSummary.classList.add("route-summary-pending")
    requestCalcBusRoute()
}

const processStopPlanStatus = (data) => {
    if (!isStopPlanSet()) {
        routeSummaryPlan.classList.add("d-none")
        routeSummaryPlan.innerHTML = ""
        return
    }

    const outOfPlace = visitsOutOfPlace(stopPlanPayload(), data.busStops.map(visitId))
    const message = outOfPlace
        ? `${outOfPlace === 1 ? "A stop" : `${outOfPlace} stops`} could not go where you put
           ${outOfPlace === 1 ? "it" : "them"}: the route's ways only allow the order below.`
        : "The stops are in the order you set."

    routeSummaryPlan.className = `alert ${outOfPlace ? "alert-warning" : "alert-light"} small py-1 px-2 mb-2`
    routeSummaryPlan.innerHTML = `${message}
        <button type="button" class="btn btn-link btn-sm p-0 align-baseline">Reset to the route's order</button>`
    routeSummaryPlan.querySelector("button").onclick = () => {
        resetStopPlan()
        routeSummary.classList.add("route-summary-pending")
        requestCalcBusRoute()
    }
}

let draggedIndex = null

export const processRouteStops = (data) => {
    routeSummary.innerHTML = ""
    routeSummary.classList.remove("route-summary-pending")
    stopsCount.textContent = String(data.busStops.length)

    const ids = data.busStops.map(visitId)
    const visitCounts = new Map()
    for (const id of ids) visitCounts.set(id, (visitCounts.get(id) ?? 0) + 1)

    const plan = planFromRoute(data.busStops)

    for (const [index, collection] of data.busStops.entries()) {
        const { area, naptan } = stopSummary(collection)
        const isPlatform = collection.platform != null
        const isStop = collection.stop != null
        // not in OSM until upload, so there is nothing to link to yet
        const isNew = isNewStop(collection.platform)
        const effectiveRole = data.busStopRoles?.[index] ?? "both"
        const roleBadge = ROLE_BADGES[effectiveRole]

        // an unnamed stop comes back as markup, which is no use as a label
        const stopName = getBusCollectionName(collection)
        const plainName = stopName.replace(/<[^>]*>/g, "")

        // S, P and A are always there, in the order the bus meets them; one the stop lacks is
        // muted, which is not a fault
        const stopLetter = isStop
            ? `<a class="stop-info-stop stop-badge"
                    title="Stop position present"
                    href="https://www.openstreetmap.org/${collection.stop.type}/${collection.stop.id}"
                    target="_blank">S</a>`
            : `<span class="stop-info-stop stop-badge stop-badge-absent" title="No stop position">S</span>`
        const platformLetter = isNew
            ? `<span class="stop-info-platform stop-badge" title="This stop is created when you upload">P</span>`
            : isPlatform
              ? `<a class="stop-info-platform stop-badge"
                    title="Platform present"
                    href="https://www.openstreetmap.org/${collection.platform.type}/${collection.platform.id}"
                    target="_blank">P</a>`
              : `<span class="stop-info-platform stop-badge stop-badge-absent" title="No platform">P</span>`

        routeSummary.appendChild(
            createElementFromHTML(`
        <div class="route-summary-item" data-stop-name="${escapeHtml(plainName)}"
            title="Click to tick off through this stop · Right-click for actions">
            <button type="button" class="stop-drag" aria-label="Drag to move stop ${index + 1} ${escapeHtml(plainName)}"
                title="Drag to move this stop">
                <span class="material-symbols-outlined" aria-hidden="true">drag_indicator</span>
            </button>
            <div class="stop-spine">
                <button type="button" class="stop-number" aria-pressed="false"
                    title="Stop ${index + 1} of ${data.busStops.length}">${index + 1}</button>
            </div>
            <div class="stop-content">
                <div class="stop-name">${styleStopName(stopName)}${
                    isNew ? ' <span class="badge text-bg-warning stop-new-badge">new</span>' : ""
                }${
                    roleBadge
                        ? ` <span class="stop-role-badge" title="${roleBadge.title}">
                            <span class="material-symbols-outlined" aria-hidden="true">${roleBadge.icon}</span>
                        </span>`
                        : ""
                }</div>
                <div class="stop-info">${stopLetter}${platformLetter}${stopAreaLetter(area)}${naptanLetter(naptan)}</div>
                ${zoomButton()}
                <button type="button" class="stop-menu-btn" aria-haspopup="menu"
                    aria-label="Actions for stop ${index + 1} ${escapeHtml(plainName)}" title="Stop actions">
                    <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
                </button>
            </div>
        </div>`),
        )

        const item = routeSummary.lastElementChild
        const latLng = collection.platform?.latLng ?? collection.stop?.latLng

        const zoomBtn = item.querySelector(".stop-info-zoom")
        if (latLng) zoomBtn.onclick = () => map.setView(latLng, 19)
        else zoomBtn.remove()

        const openMenu = (e, anchor = null) =>
            openStopMenu(
                e,
                item,
                stopMenu(
                    plan[index].role,
                    effectiveRole,
                    visitCounts.get(ids[index]) > 1,
                    index === 0,
                    index === data.busStops.length - 1,
                    `${String(index + 1).padStart(2, "0")} · ${escapeHtml(plainName)}`,
                ),
                {
                    onRole: (role) => applyStopPlan(setRole(plan, index, role)),
                    onAction: (action) => {
                        if (action === "up") applyStopPlan(moveVisit(plan, index, index - 1))
                        else if (action === "down") applyStopPlan(moveVisit(plan, index, index + 1))
                        else if (action === "again") applyStopPlan(serveAgain(plan, index))
                        else if (action === "remove") applyStopPlan(removeVisit(plan, index))
                    },
                },
                anchor,
            )

        item.oncontextmenu = (e) => openMenu(e)

        // the same menu for a keyboard: a button that is only drawn while it has focus
        const menuBtn = item.querySelector(".stop-menu-btn")
        menuBtn.onclick = (e) => openMenu(e, menuBtn)

        // only the handle starts a drag, so the names can still be selected and clicked
        const handle = item.querySelector(".stop-drag")
        handle.onpointerdown = () => {
            item.draggable = true
        }
        item.ondragstart = (e) => {
            draggedIndex = index
            e.dataTransfer.effectAllowed = "move"
            e.dataTransfer.setData("text/plain", String(index))
            item.classList.add("route-summary-item-dragging")
        }
        item.ondragend = () => {
            item.draggable = false
            draggedIndex = null
            item.classList.remove("route-summary-item-dragging")
            clearDropMarkers()
        }
    }

    for (const [index, item] of routeSummary.querySelectorAll(".route-summary-item").entries()) {
        item.onclick = (e) => {
            e.stopPropagation()

            if (e.target.closest("a, .stop-info-zoom, .stop-drag, .stop-menu-btn")) return

            summaryCheckedIndex = summaryCheckedIndex === index ? index - 1 : index
            applySummaryChecks()
        }
    }

    applySummaryChecks()
    processStopPlanStatus(data)
}

const clearDropMarkers = () => {
    for (const item of routeSummary.querySelectorAll(".route-summary-drop-before, .route-summary-drop-after"))
        item.classList.remove("route-summary-drop-before", "route-summary-drop-after")
}

// where a drop over an item puts the dragged stop: before it, or after it
const dropTarget = (e) => {
    const item = e.target.closest?.(".route-summary-item")
    if (!item) return null

    const items = [...routeSummary.querySelectorAll(".route-summary-item")]
    const rect = item.getBoundingClientRect()
    const after = e.clientY > rect.top + rect.height / 2
    return { item, index: items.indexOf(item), after }
}

routeSummary.ondragover = (e) => {
    if (draggedIndex === null) return
    const target = dropTarget(e)
    if (!target) return

    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    clearDropMarkers()
    target.item.classList.add(target.after ? "route-summary-drop-after" : "route-summary-drop-before")
}

routeSummary.ondrop = (e) => {
    if (draggedIndex === null || routeData === null) return
    const target = dropTarget(e)
    if (!target) return

    e.preventDefault()
    clearDropMarkers()

    // the position among the stops before the dragged one is taken out
    let to = target.index + (target.after ? 1 : 0)
    if (draggedIndex < to) to -= 1
    if (to === draggedIndex) return

    applyStopPlan(moveVisit(planFromRoute(routeData.busStops), draggedIndex, to))
}

sumitBackBtn.onclick = () => {
    switchView("edit")
}

submitUploadBtn.onclick = async () => {
    submitUploadBtn.disabled = true

    fetch("/upload_osm", {
        method: "POST",
        headers: {
            "Content-Encoding": "deflate",
            "Content-Type": "application/json",
        },
        body: await deflateCompress({
            relationId: relationId,
            route: routeData,
            tags: relationTags,
            tagsOriginal: relationTagsOriginal,
            comment: submitComment.value,
            imageryUsed: imageryUsedPayload(),
            newStops: newStopsPayload(),
            newStopPositions: stopPositionsPayload(),
            stopAreas: stopAreasPayload(createdPlaceholders()),
            naptanTagAdditions: tagAdditionsPayload(),
            ...routeMasterPayload(),
        }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                showMessage(
                    "danger",
                    `❌ Upload failed - ${resp.status}`,
                    await resp.text(),
                )
                return
            }

            return resp.json()
        })
        .then((data) => {
            if (!data) return

            if (!data.ok) {
                showMessage(
                    "danger",
                    `❌ Upload failed - ${data.error_code}`,
                    data.error_message,
                )
                return
            }

            // OSM assigns the real id on upload; without this the new relation would
            // be created and then be unreachable from here
            const created = data.relation_id
                ? `<br><br>Created relation <a href="${osmUrl}/relation/${data.relation_id}" target="_blank">#${data.relation_id}</a>.`
                : ""

            // the revert tool only knows about live OSM
            const revert = osmIsLive
                ? `<br><br><i>Something broke? Use <a href="https://revert.monicz.dev/?changesets=${data.changeset_id}" target="_blank">this tool</a> to revert it.</i>`
                : ""

            showMessage(
                "success",
                "✅ Upload successful",
                `The changeset <a href="${osmUrl}/changeset/${data.changeset_id}" target="_blank">${data.changeset_id}</a> has been uploaded.${created}${revert}`,
            )

            resetImageryUsed()

            // Stop areas are read back from Overpass, which is minutes behind: the next
            // variant of this line calls at the same places, and would be offered a
            // second relation for stops this upload has just grouped. The upload says
            // what ids OSM gave the relations it created, so they can be completed rather
            // than only left alone.
            noteUploadedStopAreas(stopAreasPayload(createdPlaceholders()), data.new_stop_areas ?? [])

            // back to the variants, with this one marked, so the next is one click away
            if (routeMasterViewId() !== null) {
                if (relationId !== null) markRouteUploaded(relationId)
                unloadRoute()
                showMasterPicker()
                // the list in hand was an answer from before this upload, so the variant
                // just uploaded would be named after the tags it no longer has. Asking
                // again reads the relations back from the OSM API, which is current.
                masterReloadBtn.click()
                return
            }

            unload()
        })
        .catch((error) => {
            console.error(error)
            showMessage("danger", "❌ Upload failed", error)
        })
        .finally(() => {
            submitUploadBtn.disabled = false
        })
}

submitDownloadBtn.onclick = async () => {
    submitDownloadBtn.disabled = true

    fetch("/download_osm_change", {
        method: "POST",
        headers: {
            "Content-Encoding": "deflate",
            "Content-Type": "application/json",
        },
        body: await deflateCompress({
            relationId: relationId,
            route: routeData,
            tags: relationTags,
            tagsOriginal: relationTagsOriginal,
            newStops: newStopsPayload(),
            newStopPositions: stopPositionsPayload(),
            stopAreas: stopAreasPayload(createdPlaceholders()),
            naptanTagAdditions: tagAdditionsPayload(),
            ...routeMasterPayload(),
        }),
    })
        .then(async (resp) => {
            if (!resp.ok) {
                showMessage(
                    "danger",
                    `❌ Download failed - ${resp.status}`,
                    await resp.text(),
                )
                return
            }

            return resp.blob()
        })
        .then((blob) => {
            if (!blob) return

            const a = document.createElement("a")
            a.href = URL.createObjectURL(blob)
            const name = relationId !== null ? `${relationId}` : "new"
            a.download = `relatify_${name}_${new Date().toISOString().replace(/:/g, "_")}.osc`
            a.click()
        })
        .catch((error) => {
            console.error(error)
            showMessage("danger", "❌ Download failed", error)
        })
        .finally(() => {
            submitDownloadBtn.disabled = false
        })
}

// support &load=1 in query string
const urlParams = new URLSearchParams(window.location.search)
if (urlParams.get("load") === "1") loadRelationBtn.click()
