import browser from "webextension-polyfill"
import { transliterateLatinToCyrillic, reverseTransliterateCyrillicToLatin } from "./lib/transliteration"

const ENABLED_KEY = "enabled"
const IS_DOCS = (() => {
  if (location.hostname.endsWith("docs.google.com")) return true
  try {
    const ref = document.referrer || ""
    if (ref.includes("://docs.google.com/")) return true
  } catch {}
  try {
    const origins = (location as any).ancestorOrigins as DOMStringList | string[] | undefined
    if (origins && (origins as any).length) {
      for (let i = 0; i < (origins as any).length; i++) {
        const origin = String((origins as any)[i] || "")
        if (origin.includes("://docs.google.com")) return true
      }
    }
  } catch {}
  return false
})()

let isEnabled = false

async function refreshEnabled(): Promise<void> {
  const { [ENABLED_KEY]: enabled } = await browser.storage.local.get(ENABLED_KEY)
  isEnabled = Boolean(enabled)
}

function isEditableElement(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!(target instanceof Element)) return false

  const tag = target.tagName.toLowerCase()
  if (tag === "textarea") return true
  if (tag === "input") {
    const input = target as HTMLInputElement
    const type = (input.type || "text").toLowerCase()
    if (input.readOnly || input.disabled) return false
    if (["password", "number", "range", "date", "time", "week", "month"].includes(type)) return false
    return true
  }
  // contenteditable
  const editable = (target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]")
  return Boolean(editable)
}

function isGoogleWorkspaceSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (!IS_DOCS) return false
  // Common editor containers/selectors across Docs/Slides/Sheets
  const editorLike = target.closest(
    
      ".kix-appview-editor, .docs-texteventtarget-iframe, .punch-viewer, .punch-filmstrip, [aria-label='Canvas'], [role='textbox'], svg"
    
  )
  if (editorLike) return true
  if (target instanceof HTMLCanvasElement) return true
  if (target instanceof SVGElement) return true
  const path = location.pathname
  if (/\/(document|presentation|spreadsheets)\//.test(path)) return true
  return false
}

function isWorkspaceTextEventFrame(): boolean {
  if (!IS_DOCS) return false
  const frameEl = window.frameElement as HTMLElement | null
  if (!frameEl) return false
  const cls = (frameEl.getAttribute("class") || "") + " " + (frameEl.getAttribute("id") || "")
  // Docs/Slides use textevent target iframes with class names containing this token
  if (/texteventtarget-iframe/.test(cls)) return true
  return false
}

function sendInsertToWorkspaceTextEventFrames(text: string, inputType: string): boolean {
  try {
    const iframes = Array.from(document.querySelectorAll("iframe")) as HTMLIFrameElement[]
    let sent = false
    for (const iframe of iframes) {
      const idClass = `${iframe.id} ${iframe.className}`
      if (/texteventtarget-iframe/.test(idClass)) {
        iframe.contentWindow?.postMessage({ __kirilleer: true, type: "insert", text, inputType }, "*")
        sent = true
      }
    }
    return sent
  } catch {
    return false
  }
}

// Listen for parent frame messages inside textevent iframe and perform insertion
window.addEventListener("message", (ev: MessageEvent) => {
  const data = (ev && ev.data) as any
  if (!data || data.__kirilleer !== true) return
  if (data.type === "insert") {
    if (!isWorkspaceTextEventFrame()) return
    const text: string = typeof data.text === "string" ? data.text : ""
    if (!text) return
    const inputType: string = typeof data.inputType === "string" ? data.inputType : "insertText"
    insertIntoActiveEditable(text, inputType)
    return
  }
  if (data.type === "ready") {
    ;(window as any).__kirilleerInjectedReady = true
  }
})

function getSelectionInContentEditable(root: HTMLElement): { range: Range | null } {
  const sel = root.ownerDocument.getSelection()
  if (!sel || sel.rangeCount === 0) return { range: null }
  const range = sel.getRangeAt(0)
  return { range }
}

function insertIntoActiveEditable(text: string, inputType: string = "insertText"): void {
  const active = (document.activeElement as Element | null)
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    const start = active.selectionStart ?? active.value.length
    const end = active.selectionEnd ?? start
    active.setRangeText(text, start, end, "end")
    try {
      active.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text }))
    } catch {
      // ignore
    }
    return
  }
  const editableRoot = (active as HTMLElement | null)?.closest("[contenteditable=true],[contenteditable=\"\"]") as HTMLElement | null
  if (editableRoot) {
    const sel = editableRoot.ownerDocument.getSelection()
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0)
      range.deleteContents()
      range.insertNode(document.createTextNode(text))
      range.collapse(false)
      try {
        editableRoot.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text }))
      } catch {
        // ignore
      }
      return
    }
  }
  execCommandInsert(text)
}

function handleBeforeInput(e: InputEvent): void {
  if (!isEnabled) return
  if (e.isComposing) return
  if (!isEditableElement(e.target)) return

  const inputType = e.inputType
  if (!inputType.startsWith("insert")) return

  // Extract incoming text
  const data = e.data ?? ""

  // Only process if there is data (typing or paste-as-insert); clipboard events handled separately
  if (data.length === 0) return

  // Prevent the default insertion and perform controlled replace
  e.preventDefault()

  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
    const el = e.target
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? start

    // Build local latin window: prior text right before selection
    const left = el.value.slice(0, start)
    const right = el.value.slice(end)

    const leftTail = left.slice(Math.max(0, left.length - 4))
    const leftTailLatin = reverseTransliterateCyrillicToLatin(leftTail)
    const newLatin = leftTailLatin + data
    const newCyrWindow = transliterateLatinToCyrillic(newLatin, { preserveCase: true, asciiHarmony: false })

    // Replace only the leftTail with its transliterated counterpart + new data transliterated
    const newLeft = left.slice(0, left.length - leftTail.length) + newCyrWindow
    const newValue = newLeft + right
    const newCaret = newLeft.length

    el.value = newValue
    el.setSelectionRange(newCaret, newCaret)
    el.dispatchEvent(new InputEvent("input", { bubbles: true }))
    return
  }

  // contenteditable flow
  const editableRoot = (e.target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]") as HTMLElement | null
  if (!editableRoot) return

  const { range } = getSelectionInContentEditable(editableRoot)
  if (!range) return

  range.deleteContents()

  // Create a text node to compute insertion
  const textNode = document.createTextNode("")
  range.insertNode(textNode)

  // Determine left context
  const walker = document.createTreeWalker(editableRoot, NodeFilter.SHOW_TEXT)
  let leftText = ""
  let node: Node | null = walker.nextNode()
  while (node) {
    if (node === textNode) break
    leftText += (node as Text).textContent ?? ""
    node = walker.nextNode()
  }
  const leftTail = leftText.slice(Math.max(0, leftText.length - 4))
  const leftTailLatin = reverseTransliterateCyrillicToLatin(leftTail)
  const newLatin = leftTailLatin + data
  const newCyrWindow = transliterateLatinToCyrillic(newLatin, { preserveCase: true, asciiHarmony: false })

  textNode.textContent = newCyrWindow

  // Move caret to end of inserted text
  const sel = editableRoot.ownerDocument.getSelection()
  if (sel) {
    sel.removeAllRanges()
    const afterRange = document.createRange()
    afterRange.setStartAfter(textNode)
    afterRange.collapse(true)
    sel.addRange(afterRange)
  }
}

function execCommandInsert(text: string): void {
  try {
    document.execCommand("insertText", false, text)
  } catch {
    console.error("Failed to insert text using execCommand", text)
  }
  // Also dispatch an input event in case the editor listens for it
  const target = (document.activeElement as HTMLElement) || document.body
  try {
    target.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })
    )
  } catch {
    console.error("Failed to dispatch input event", text)
  }
}

function handleKeydown(e: KeyboardEvent): void {
  if (!isEnabled) return
  if (e.isComposing) return

  // If inside Google Workspace textevent iframe, insert directly into its focused input/contenteditable
  if (isWorkspaceTextEventFrame()) {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const key = e.key
    if (!key || key.length !== 1) return
    e.preventDefault()
    const cyr = transliterateLatinToCyrillic(key, { preserveCase: true, asciiHarmony: false })
    insertIntoActiveEditable(cyr, "insertText")
    return
  }

  // Let normal logic handle standard editable elements
  if (isEditableElement(e.target)) return

  // Fallback for Google Docs/Slides/Sheets surfaces
  if (!isGoogleWorkspaceSurface(e.target)) return

  // Ignore modifier combos and non-character keys
  if (e.ctrlKey || e.metaKey || e.altKey) return

  const key = e.key
  if (!key || key.length !== 1) {
    // Reset behavior for navigation/enter/backspace is default
    return
  }

  e.preventDefault()

  const cyr = transliterateLatinToCyrillic(key, { preserveCase: true, asciiHarmony: false })
  // Try direct textevent iframe insertion from parent
  if (!sendInsertToWorkspaceTextEventFrames(cyr, "insertText")) {
    execCommandInsert(cyr)
  }
}

function handlePaste(e: ClipboardEvent): void {
  if (!isEnabled) return

  if (isWorkspaceTextEventFrame()) {
    const text = e.clipboardData?.getData("text/plain") ?? ""
    if (!text) return
    e.preventDefault()
    const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
      preserveCase: true,
      asciiHarmony: false,
    })
    insertIntoActiveEditable(cyr, "insertFromPaste")
    return
  }

  if (!isEditableElement(e.target)) {
    // Fallback for Google Docs/Slides/Sheets surfaces
    if (isGoogleWorkspaceSurface(e.target)) {
      const text = e.clipboardData?.getData("text/plain") ?? ""
      if (!text) return
      e.preventDefault()
      const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
        preserveCase: true,
        asciiHarmony: false,
      })
      if (!sendInsertToWorkspaceTextEventFrames(cyr, "insertFromPaste")) {
        execCommandInsert(cyr)
      }
    }
    return
  }
  const text = e.clipboardData?.getData("text/plain") ?? ""
  if (!text) return
  e.preventDefault()

  const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
    preserveCase: true,
    asciiHarmony: false,
  })

  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
    const el = e.target
    el.setRangeText(cyr, el.selectionStart ?? 0, el.selectionEnd ?? 0, "end")
    el.dispatchEvent(new InputEvent("input", { bubbles: true }))
    return
  }

  const editableRoot = (e.target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]") as HTMLElement | null
  if (!editableRoot) return
  const sel = editableRoot.ownerDocument.getSelection()
  if (!sel || sel.rangeCount === 0) return
  const range = sel.getRangeAt(0)
  range.deleteContents()
  range.insertNode(document.createTextNode(cyr))
  range.collapse(false)
  try {
    (editableRoot as HTMLElement).dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: cyr })
    )
  } catch {}
}

function handleDrop(e: DragEvent): void {
  if (!isEnabled) return

  if (isWorkspaceTextEventFrame()) {
    const text = e.dataTransfer?.getData("text/plain") ?? ""
    if (!text) return
    e.preventDefault()
    const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
      preserveCase: true,
      asciiHarmony: false,
    })
    insertIntoActiveEditable(cyr, "insertFromDrop")
    return
  }

  if (!isEditableElement(e.target)) {
    if (isGoogleWorkspaceSurface(e.target)) {
      const text = e.dataTransfer?.getData("text/plain") ?? ""
      if (!text) return
      e.preventDefault()
      const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
        preserveCase: true,
        asciiHarmony: false,
      })
  if (!sendInsertToWorkspaceTextEventFrames(cyr, "insertFromDrop")) {
    execCommandInsert(cyr)
  }
    }
    return
  }
  const text = e.dataTransfer?.getData("text/plain") ?? ""
  if (!text) return
  e.preventDefault()
  const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
    preserveCase: true,
    asciiHarmony: false,
  })

  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
    const el = e.target
    el.setRangeText(cyr, el.selectionStart ?? 0, el.selectionEnd ?? 0, "end")
    el.dispatchEvent(new InputEvent("input", { bubbles: true }))
    return
  }
  const editableRoot = (e.target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]") as HTMLElement | null
  if (!editableRoot) return
  const sel = editableRoot.ownerDocument.getSelection()
  if (!sel || sel.rangeCount === 0) return
  const range = sel.getRangeAt(0)
  range.deleteContents()
  range.insertNode(document.createTextNode(cyr))
  range.collapse(false)
  try {
    (editableRoot as HTMLElement).dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertFromDrop", data: cyr })
    )
  } catch {}
}

function addListeners(): void {
  document.addEventListener("beforeinput", handleBeforeInput as EventListener, true)
  document.addEventListener("keydown", handleKeydown, true)
  document.addEventListener("paste", handlePaste, true)
  document.addEventListener("drop", handleDrop, true)
}

function removeListeners(): void {
  document.removeEventListener("beforeinput", handleBeforeInput as EventListener, true)
  document.removeEventListener("keydown", handleKeydown, true)
  document.removeEventListener("paste", handlePaste, true)
  document.removeEventListener("drop", handleDrop, true)
}

function applyEnabledState(): void {
  // On Google Docs we delegate to an injected main-world script
  if (IS_DOCS) return
  if (isEnabled) addListeners()
  else removeListeners()
}

function injectMainWorld(): void {
  try {
    const url = browser.runtime.getURL("src/injected.js")
    const s = document.createElement("script")
    s.src = url
    s.async = false
    s.dataset.kirilleer = "1"
    ;(document.documentElement || document.head || document.body).appendChild(s)
    s.parentNode?.removeChild(s)
  } catch {}
}

function postEnabledToInjected(): void {
  try {
    window.postMessage({ __kirilleer: true, type: "setEnabled", value: isEnabled }, "*")
  } catch {}
}

// Initialize
;(async () => {
  await refreshEnabled()
  applyEnabledState()
  if (IS_DOCS) {
    injectMainWorld()
    postEnabledToInjected()
    let timedOut = false
    const t = setTimeout(() => {
      timedOut = true
      // Fall back to content listeners if injection failed
      addListeners()
    }, 1000)
    const onReady = (ev: MessageEvent) => {
      const data = ev.data as any
      if (!data || data.__kirilleer !== true || data.type !== "ready") return
      if (timedOut) return
      clearTimeout(t)
      window.removeEventListener("message", onReady, true)
    }
    window.addEventListener("message", onReady, true)
  }
})()

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return
  if (Object.prototype.hasOwnProperty.call(changes, ENABLED_KEY)) {
    isEnabled = Boolean(changes[ENABLED_KEY].newValue)
    applyEnabledState()
    if (IS_DOCS) postEnabledToInjected()
  }
})


