// Shows which route master the loaded route belongs to, what else is in it, and what is
// about to change: the master it will join or be created in, and the ones it will leave.

import { showMessage } from "./messageBox.js"
import { setRelationTag } from "./relationTagEditor.js"
import {
    clearPendingRouteMaster,
    createRouteMaster,
    currentRouteMasters,
    describeMaster,
    describeRoute,
    detachRouteMaster,
    editRouteMasterTags,
    followRouteTags,
    invalidateRouteMasterCandidates,
    isDetaching,
    linkRouteMaster,
    mismatchesOf,
    pendingRouteMaster,
    refreshRouteMasters,
    routeMasterCandidates,
    routeMastersKnown,
    routeValue,
    setPendingRouteMasterTags,
    setRouteMasters,
    undescribedMemberCount,
    undetachRouteMaster,
    wouldBeLeftEmpty,
} from "./routeMasters.js"
import { createTagEditor } from "./tagEditor.js"
import { osmUrl } from "./utils.js"

const container = document.getElementById("edit-route-master")
const tagsWrap = document.getElementById("edit-route-master-tags-wrap")

// the route's tags as they stand, for seeding a new master and for finding its siblings
let routeTags = {}
let relationId = null
let isCreating = false
// the downloaded area the siblings are looked for in
let bounds = null
// set by menu.js, which owns the button that goes on to the summary
let onChanged = () => {}

export const setRouteMasterChangeHandler = (handler) => {
    onChanged = handler
}

// also menu.js, which owns loading a relation: a sibling to edit next, or the master
// itself to see every variant at once
let onEditRoute = () => {}
let onShowMaster = () => {}

export const setRouteNavigationHandlers = ({ editRoute, showMaster }) => {
    onEditRoute = editRoute
    onShowMaster = showMaster
}

// A master's tags are edited by an editor of its own, the route's being a separate one.
// Nothing about it is route-specific beyond the keys worth offering first.
const tagEditor = createTagEditor({
    tableBody: document.getElementById("edit-route-master-tags"),
    toggleButton: document.getElementById("edit-route-master-tags-toggle"),
    addButton: document.getElementById("edit-route-master-tags-add"),
    featuredKeys: ["name", "ref", "network", "operator", "colour"],
    // what makes it a master, and what the application reads it back by
    lockedKeys: new Set(["type", "route_master"]),
    wideElement: document.getElementById("menu"),
    onChange: (tags) => {
        setPendingRouteMasterTags(tags)
        followMasterRef(tags)
    },
})

/**
 * Corrects the route's ref from the master's, which is the same correction made the other
 * way round.
 *
 * Only for a master being created: one already in OSM holds other routes as well, and its
 * ref is not this route's to be renamed by. Clearing the master's ref does not clear the
 * route's — a field being emptied to be retyped is not an instruction to throw away the
 * ref of the relation being edited.
 *
 * This is also what stops the two from chasing each other: when the master's ref changed
 * only because it followed the route, the two already agree and there is nothing to send
 * back.
 */
const followMasterRef = (tags) => {
    const pending = pendingRouteMaster()
    if (tags === null || pending === null || pending.id !== null) return

    const ref = tags.ref?.trim() ?? ""
    if (!ref || ref === (routeTags.ref?.trim() ?? "")) return

    setRelationTag("ref", ref)
}

const changed = () => {
    render()
    onChanged()
}

const relationLink = (id, text) => {
    const a = document.createElement("a")
    a.href = `${osmUrl}/relation/${id}`
    a.target = "_blank"
    // names come from OSM, so they are set as text and never as markup
    a.textContent = text
    return a
}

const makeNote = (text, severity = null) => {
    const div = document.createElement("div")
    div.className = severity
        ? `route-master-note warning-${severity}`
        : "route-master-note"
    div.textContent = text
    return div
}

const makeButton = (text, onclick, { primary = false } = {}) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = primary
        ? "btn btn-sm btn-outline-primary route-master-action"
        : "btn btn-link btn-sm p-0 route-master-action"
    button.textContent = text
    button.onclick = onclick
    return button
}

const makeActions = (...buttons) => {
    const row = document.createElement("div")
    row.className = "route-master-actions"
    row.append(...buttons.filter(Boolean))
    return row
}

const makeIconButton = (icon, label, onclick, { danger = false } = {}) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `btn btn-icon route-master-icon${danger ? " is-danger" : ""}`
    button.setAttribute("aria-label", label)
    button.title = label

    const glyph = document.createElement("span")
    glyph.className = "material-symbols-outlined"
    glyph.setAttribute("aria-hidden", "true")
    glyph.textContent = icon
    button.appendChild(glyph)

    button.onclick = onclick
    return button
}

// One line: which master this is, and what can be done to it. The variants it holds are in
// the menu at the top of the panel.
const makeMasterHeading = (master, actions) => {
    const row = document.createElement("div")
    row.className = "route-master-row"

    const title = document.createElement("div")
    title.className = "route-master-heading"

    const label = document.createElement("span")
    label.className = "route-master-title"
    label.textContent = "Route master"
    title.appendChild(label)

    const id = document.createElement("span")
    id.className = "route-master-id"
    id.append(" · ")
    id.appendChild(relationLink(master.id, `${master.id}`))
    title.appendChild(id)

    const buttons = document.createElement("div")
    buttons.className = "route-master-row-actions"
    buttons.append(...actions.filter(Boolean))

    row.append(title, buttons)
    return row
}

const makeMasterBlock = (master) => {
    const block = document.createElement("div")
    block.className = "route-master-block"

    const pending = pendingRouteMaster()
    const editing = pending?.id === master.id && pending.tagsOriginal !== null
    const leaving = isDetaching(master.id)

    block.appendChild(
        makeMasterHeading(
            master,
            leaving
                ? []
                : [
                      makeEditTagsButton(editing, () => {
                          if (editing) clearPendingRouteMaster()
                          else editRouteMasterTags(master)
                          changed()
                      }),
                      makeIconButton(
                          "link_off",
                          "Remove route from master",
                          () => {
                              detachRouteMaster(master.id)
                              changed()
                          },
                          { danger: true },
                      ),
                  ],
        ),
    )

    const plural = (count) => (count !== 1 ? "s" : "")
    const undescribed = undescribedMemberCount(master)

    if (undescribed > 0)
        block.appendChild(
            makeNote(
                master.routes.length
                    ? `${undescribed} more member${plural(undescribed)} not listed.`
                    : `Holds ${master.members.length} member${plural(master.members.length)}.`,
            ),
        )

    for (const mismatch of mismatchesOf(master, routeTags))
        block.appendChild(makeNote(mismatch, "LOW"))

    if (isDetaching(master.id)) {
        block.appendChild(
            makeNote("This route will be removed from it.", "LOW"),
        )

        if (wouldBeLeftEmpty(master, relationId))
            block.appendChild(
                makeNote(
                    "It holds nothing else, so it will be left empty. Deleting the relation has to be done elsewhere.",
                    "LOW",
                ),
            )

        block.appendChild(
            makeActions(
                makeButton("Keep it here", () => {
                    undetachRouteMaster(master.id)
                    changed()
                }),
            ),
        )
        return block
    }

    if (wouldBeLeftEmpty(master, relationId))
        block.appendChild(
            makeNote("This route is its only member; removing it would leave the master empty.", "LOW"),
        )

    return block
}

const makeEditTagsButton = (editing, onclick) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "btn btn-sm route-master-edit"
    button.setAttribute("aria-expanded", String(editing))

    const glyph = document.createElement("span")
    glyph.className = "material-symbols-outlined"
    glyph.setAttribute("aria-hidden", "true")
    glyph.textContent = editing ? "check" : "edit"

    const text = document.createElement("span")
    text.textContent = editing ? "Done" : "Edit tags"

    button.append(glyph, text)
    button.onclick = onclick
    return button
}

// The variants of the route's master, as a menu in the header with a check on this one.
// Shown only when there is another to switch to.
const variantsDropdown = document.getElementById("variants-dropdown")
const variantsMenu = document.getElementById("variants-menu")
const variantsCount = document.getElementById("variants-count")

const renderVariants = (masters) => {
    const master = masters.find((candidate) => candidate.routes.length > 1) ?? null

    variantsDropdown.classList.toggle("d-none", master === null)
    if (master === null) {
        variantsMenu.replaceChildren()
        return
    }

    variantsCount.textContent = `${master.routes.length}`
    const title = `Switch route variant (${master.routes.length} in route_master)`
    const toggle = variantsDropdown.querySelector(".btn-variants")
    toggle.setAttribute("aria-label", title)
    toggle.title = title

    const heading = document.createElement("div")
    heading.className = "variants-heading"
    const label = document.createElement("span")
    label.className = "section-label"
    label.textContent = "Route variants"
    const id = document.createElement("span")
    id.className = "variants-master-id"
    id.textContent = `${master.id}`
    heading.append(label, id)

    const items = master.routes.map((route) => {
        const current = route.id === relationId
        const item = document.createElement("button")
        item.type = "button"
        item.className = `dropdown-item variants-item${current ? " active" : ""}`
        item.setAttribute("role", "menuitemradio")
        item.setAttribute("aria-checked", String(current))

        // names come from OSM, so they are set as text and never as markup
        const name = document.createElement("span")
        name.className = "variants-item-name"
        name.textContent = describeRoute(route)
        item.appendChild(name)

        if (current) {
            const check = document.createElement("span")
            check.className = "material-symbols-outlined"
            check.setAttribute("aria-hidden", "true")
            check.textContent = "check"
            item.appendChild(check)
        } else {
            item.onclick = () => onEditRoute(route.id)
        }

        return item
    })

    const all = document.createElement("button")
    all.type = "button"
    all.className = "dropdown-item variants-all"
    all.setAttribute("role", "menuitem")
    all.textContent = "Show all variants"
    all.onclick = () => onShowMaster(master.id)

    const divider = document.createElement("hr")
    divider.className = "dropdown-divider"

    variantsMenu.replaceChildren(heading, ...items, divider, all)
}

// What is about to happen, when it is not simply "nothing": the master this route will
// join, or the one it will be created in.
const makePendingBlock = () => {
    const pending = pendingRouteMaster()
    if (pending === null) return null

    const block = document.createElement("div")
    block.className = "route-master-block route-master-pending"

    if (pending.id === null) {
        block.appendChild(
            makeNote("A route master will be created for this route.", "LOW"),
        )
    } else if (
        currentRouteMasters().some((master) => master.id === pending.id)
    ) {
        // already a member: only its tags are being changed
        block.appendChild(
            makeNote(`Editing the tags of route master #${pending.id}.`, "LOW"),
        )
    } else {
        const found = routeMasterCandidates().find(
            (master) => master.id === pending.id,
        )
        const name = found ? describeMaster(found) : `#${pending.id}`
        block.appendChild(
            makeNote(
                pending.automatic
                    ? `This route will be added to ${name}, which its ref and network match.`
                    : `This route will be added to ${name}.`,
                "LOW",
            ),
        )
    }

    block.appendChild(
        makeActions(
            makeButton("Undo", () => {
                clearPendingRouteMaster()
                changed()
            }),
        ),
    )

    return block
}

// The masters this route could join, when it is in none. Looking for them is asked for
// rather than done on every edit; a ref is what they are found by, and a route being
// created has none until the mapper types one.
const makeCandidateChooser = () => {
    const candidates = routeMasterCandidates()
    const block = document.createElement("div")
    block.className = "route-master-block"

    const ref = routeTags?.ref?.trim() ?? ""
    const unanswered =
        searchedKey === null || siblingKey(routeTags) !== searchedKey

    if (!ref) {
        block.appendChild(
            makeNote("A route master is found by ref, so fill one in above."),
        )
    } else if (searching) {
        block.appendChild(makeNote("Looking for route masters…"))
    } else if (unanswered) {
        block.appendChild(
            makeNote(`Nothing has been looked up for ref ${ref} yet.`),
        )
    } else if (!candidates.length) {
        block.appendChild(
            makeNote(
                `No route master was found for ref ${ref} in the downloaded area.`,
            ),
        )
    }

    let select = null

    if (candidates.length) {
        select = document.createElement("select")
        select.className = "form-select form-select-sm"

        for (const master of candidates) {
            const option = document.createElement("option")
            option.value = `${master.id}`
            option.textContent = `${describeMaster(master)} (#${master.id})`
            select.appendChild(option)
        }

        block.appendChild(select)
    }

    block.appendChild(
        makeActions(
            select &&
                makeButton(
                    "Add to it",
                    () => {
                        const found = candidates.find(
                            (master) => `${master.id}` === select.value,
                        )
                        if (found) linkRouteMaster(found)
                        changed()
                    },
                    { primary: true },
                ),
            // an answer can still be asked for again: the master may have been made, or
            // the area grown, since the one that came down with the download
            ref &&
                !searching &&
                makeButton(
                    unanswered ? "Find route masters" : "Search again",
                    searchRouteMasters,
                    { primary: unanswered },
                ),
            makeButton("Create one", () => {
                createRouteMaster(routeTags)
                changed()
            }),
        ),
    )

    return block
}

// The tag table belongs to whatever master is being created or edited, and to nothing
// otherwise; loading it afresh each time keeps it from showing another master's tags.
let editingKey = null

const syncTagEditor = () => {
    const pending = pendingRouteMaster()
    const editable =
        pending !== null &&
        (pending.id === null || pending.tagsOriginal !== null)
    const key = editable ? `${pending.id}` : null

    tagsWrap.classList.toggle("d-none", !editable)

    if (key === editingKey) return
    editingKey = key

    if (editable) tagEditor.load(pending.tags)
    else tagEditor.unload()
}

const render = () => {
    shownKey = siblingKey(routeTags)

    const masters = currentRouteMasters()

    // a route in a master is headed by the master's own line; any other state needs naming
    const children = []
    if (masters.length === 0 || !routeMastersKnown()) {
        const heading = document.createElement("div")
        heading.className = "route-master-title"
        heading.textContent = "Route master"
        children.push(heading)
    }

    renderVariants(routeMastersKnown() ? masters : [])

    if (!routeMastersKnown()) {
        children.push(
            makeNote(
                "Could not check whether this route is in a route master. Reload the relation to try again.",
                "LOW",
            ),
        )
    } else {
        if (masters.length > 1)
            children.push(
                makeNote(
                    `This route is in ${masters.length} route masters. It should be in only one.`,
                    "LOW",
                ),
            )

        for (const master of masters) children.push(makeMasterBlock(master))

        // every master it is in is being left, so it is on its way to having none
        const leavingAll =
            masters.length > 0 &&
            masters.every((master) => isDetaching(master.id))

        if (masters.length === 0 || leavingAll) {
            if (pendingRouteMaster() === null) {
                children.push(
                    makeNote(
                        isCreating
                            ? "A route being created is not in one yet."
                            : "Not in a route master.",
                        isCreating ? null : "LOW",
                    ),
                )
                children.push(makeCandidateChooser())
            }
        }

        const queued = makePendingBlock()
        if (queued) children.push(queued)
    }

    container.replaceChildren(...children)
    container.classList.remove("d-none")

    syncTagEditor()
}

export const processRouteMasters = (data, options = {}) => {
    // A merge download is more map data for the relation already open. The master queued
    // against it is the mapper's, and what it was queued against was an answer about the
    // relation's own tags and membership — neither of which panning the map changes. For a
    // relation being created it would not even be that: it exists nowhere but here, so
    // every download answers with the bare tags a new route starts from, and the siblings
    // of a route whose ref is not among them are none. Only the downloaded area has grown.
    if (data?.fetchMerge && bounds !== null) {
        bounds = data.bounds ?? bounds
        return
    }

    setRouteMasters(data)

    routeTags = data?.tags ?? {}
    relationId = options.relationId ?? null
    isCreating = options.isCreating ?? false
    bounds = data?.bounds ?? null
    searchedKey = siblingKey(routeTags)

    if (data === null) {
        container.replaceChildren()
        container.classList.add("d-none")
        renderVariants([])
        syncTagEditor()
        return
    }

    render()
}

// What a lookup is made of. A route being created is downloaded before it has any of it,
// which is why the answer then is that there are no siblings: there was nothing to ask.
const siblingKey = (tags) =>
    `${tags?.ref?.trim() ?? ""}|${tags?.network?.trim() ?? ""}|${routeValue(tags).trim()}`

// The tags the candidate list is an answer to, or null when it is an answer to nothing.
let searchedKey = null
// the tags the section was last drawn for, so a ref typed a character at a time is not
// left showing the first character
let shownKey = null
let searching = false

// The route's tags changed under the answer that is being shown. Nothing is looked up
// here: a query per keystroke is a query per keystroke on a shared Overpass instance, and
// the mapper may not care about masters at all. What was found for the old ref is simply
// no longer offered.
export const noteRouteTags = (tags) => {
    routeTags = tags ?? {}

    // a master queued for creation was named after the route, and goes on being named
    // after it until the mapper says otherwise
    const followed = followRouteTags(routeTags)
    for (const key of followed)
        tagEditor.setTag(key, pendingRouteMaster().tags[key] ?? "")

    const key = siblingKey(routeTags)

    if (searchedKey !== null && key !== searchedKey) {
        searchedKey = null
        invalidateRouteMasterCandidates()
    }

    // What is shown names the ref, so it is drawn again for every ref it names and not
    // only for the keystroke that first made the answer stale.
    if (key === shownKey) return

    render()
}

const searchRouteMasters = () => {
    if (searching || bounds === null) return

    const key = siblingKey(routeTags)
    searching = true
    render()

    fetch("/query_route_masters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            relationId: relationId,
            tags: routeTags,
            bounds: [
                bounds.minlat,
                bounds.minlon,
                bounds.maxlat,
                bounds.maxlon,
            ],
        }),
    })
        .then(async (resp) => {
            if (!resp.ok) throw new Error(await resp.text())
            return resp.json()
        })
        .then((data) => {
            searchedKey = key
            refreshRouteMasters({ ...data, tags: routeTags })
        })
        .catch((error) => {
            // taking a failed lookup for an answer would offer a master beside one it
            // simply could not see, so it stays unanswered and can be asked again
            searchedKey = null
            showMessage("danger", "❌ Could not look for route masters", error)
        })
        .finally(() => {
            searching = false
            changed()
        })
}
