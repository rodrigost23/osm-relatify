// The stops and platforms of the relation that would be lost on upload, because nothing
// the page loaded stands for them, or that call a stop position a platform or the other
// way round. Each one has to be replaced by a stop the mapper picks, or let go knowingly,
// before the route can be finished.

/** @type {{type: string, id: string|number, role: string, reason: string, latLng: [number, number]|null, name: string, description: string, resolution: null|"replaced"|"removed"}[]} */
let items = []

let changedHandler = () => {}

// menu.js rebuilds the warnings; it cannot be imported from here without a cycle
export const setUnmatchedChangedHandler = (handler) => {
    changedHandler = handler
}

export const processUnmatchedMembers = (data) => {
    // a further download only adds to what is loaded, and says nothing about the relation
    if (data !== null && data.fetchMerge) return

    items = (data?.unmatchedMembers ?? []).map((m) => ({ ...m, resolution: null }))
}

export const unmatchedMembers = () => items

export const unresolvedMembers = () => items.filter((m) => m.resolution === null)

export const droppedMembers = () => items.filter((m) => m.resolution === "removed")

// the kind of stop the member's role asks for
export const wantedKind = (item) => (item.role.startsWith("platform") ? "platform" : "stop")

export const resolveMember = (item, resolution) => {
    item.resolution = resolution
    changedHandler()
}
