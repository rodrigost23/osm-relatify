const messageModalSelector = document.getElementById("message-modal")
const messageModal = new bootstrap.Modal(messageModalSelector, {})
const messageModalHeader = messageModalSelector.querySelector(".modal-header")
const messageModalState = messageModalSelector.querySelector(".modal-state")
const messageModalTitle = messageModalSelector.querySelector(".modal-title")
const messageModalBody = messageModalSelector.querySelector(".modal-body")

// colour only says what state the message is in
const STATES = {
    info: { state: "info", icon: "info" },
    success: { state: "success", icon: "check_circle" },
    warning: { state: "warning", icon: "warning" },
    danger: { state: "danger", icon: "error" },
}

export const showMessage = (color, title, body) => {
    const { state, icon } = STATES[color] ?? STATES.info

    messageModalHeader.dataset.state = state
    messageModalState.textContent = icon
    // the state icon replaces the emoji the callers put in front of a title
    messageModalTitle.innerHTML = String(title).replace(/^\s*\p{Extended_Pictographic}️?\s*/u, "")
    messageModalBody.innerHTML = body
    messageModal.show()
}

window.showMessage = showMessage
