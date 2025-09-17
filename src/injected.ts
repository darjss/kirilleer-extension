import { transliterateLatinToCyrillic, reverseTransliterateCyrillicToLatin } from "./lib/transliteration"

let enabled = false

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
  const editable = (target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]")
  return Boolean(editable)
}

function isGoogleWorkspaceSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (!location.hostname.endsWith("docs.google.com")) return false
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
  if (!location.hostname.endsWith("docs.google.com")) return false
  const frameEl = window.frameElement as HTMLElement | null
  if (!frameEl) return false
  const cls = (frameEl.getAttribute("class") || "") + " " + (frameEl.getAttribute("id") || "")
  if (/texteventtarget-iframe/.test(cls)) return true
  return false
}

function getSelectionInContentEditable(root: HTMLElement): { range: Range | null } {
  const sel = root.ownerDocument.getSelection()
  if (!sel || sel.rangeCount === 0) return { range: null }
  const range = sel.getRangeAt(0)
  return { range }
}

function execCommandInsert(text: string): void {
  try {
    document.execCommand("insertText", false, text)
  } catch {}
  const target = (document.activeElement as HTMLElement) || document.body
  try {
    target.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })
    )
  } catch {}
}

function insertIntoActiveEditable(text: string, inputType: string = "insertText"): void {
  const active = (document.activeElement as Element | null)
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    const start = active.selectionStart ?? active.value.length
    const end = active.selectionEnd ?? start
    active.setRangeText(text, start, end, "end")
    try {
      active.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text }))
    } catch {}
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
      } catch {}
      return
    }
  }
  execCommandInsert(text)
}

function handleBeforeInput(e: InputEvent): void {
  if (!enabled) return
  if (e.isComposing) return
  if (!isEditableElement(e.target)) return

  const inputType = e.inputType || ""
  if (!inputType.startsWith("insert")) return

  const data = e.data ?? ""
  if (data.length === 0) return

  e.preventDefault()

  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
    const el = e.target
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? start

    const left = el.value.slice(0, start)
    const right = el.value.slice(end)

    const leftTail = left.slice(Math.max(0, left.length - 4))
    const leftTailLatin = reverseTransliterateCyrillicToLatin(leftTail)
    const newLatin = leftTailLatin + data
    const newCyrWindow = transliterateLatinToCyrillic(newLatin, { preserveCase: true, asciiHarmony: false })

    const newLeft = left.slice(0, left.length - leftTail.length) + newCyrWindow
    const newValue = newLeft + right
    const newCaret = newLeft.length

    el.value = newValue
    el.setSelectionRange(newCaret, newCaret)
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: inputType || "insertText" }))
    return
  }

  const editableRoot = (e.target as HTMLElement).closest("[contenteditable=true],[contenteditable=\"\"]") as HTMLElement | null
  if (!editableRoot) return

  const { range } = getSelectionInContentEditable(editableRoot)
  if (!range) return

  range.deleteContents()

  const placeholder = document.createTextNode("")
  range.insertNode(placeholder)

  const walker = document.createTreeWalker(editableRoot, NodeFilter.SHOW_TEXT)
  let leftText = ""
  let node: Node | null = walker.nextNode()
  while (node) {
    if (node === placeholder) break
    leftText += (node as Text).textContent ?? ""
    node = walker.nextNode()
  }

  const leftTail = leftText.slice(Math.max(0, leftText.length - 4))
  const leftTailLatin = reverseTransliterateCyrillicToLatin(leftTail)
  const newLatin = leftTailLatin + data
  const newCyrWindow = transliterateLatinToCyrillic(newLatin, { preserveCase: true, asciiHarmony: false })

  placeholder.textContent = newCyrWindow

  const sel = editableRoot.ownerDocument.getSelection()
  if (sel) {
    sel.removeAllRanges()
    const afterRange = document.createRange()
    afterRange.setStartAfter(placeholder)
    afterRange.collapse(true)
    sel.addRange(afterRange)
  }
}

function handleKeydown(e: KeyboardEvent): void {
  if (!enabled) return
  if (e.isComposing) return

  if (isEditableElement(e.target)) return

  if (isWorkspaceTextEventFrame()) {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const key = e.key
    if (!key || key.length !== 1) return
    e.preventDefault()
    const cyr = transliterateLatinToCyrillic(key, { preserveCase: true, asciiHarmony: false })
    insertIntoActiveEditable(cyr, "insertText")
    return
  }

  if (!isGoogleWorkspaceSurface(e.target)) return

  if (e.ctrlKey || e.metaKey || e.altKey) return
  const key = e.key
  if (!key || key.length !== 1) return

  e.preventDefault()
  const cyr = transliterateLatinToCyrillic(key, { preserveCase: true, asciiHarmony: false })
  execCommandInsert(cyr)
}

function handlePaste(e: ClipboardEvent): void {
  if (!enabled) return
  const text = e.clipboardData?.getData("text/plain") ?? ""
  if (!text) return

  const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
    preserveCase: true,
    asciiHarmony: false,
  })

  if (isEditableElement(e.target)) {
    e.preventDefault()
    insertIntoActiveEditable(cyr, "insertFromPaste")
    return
  }

  if (isGoogleWorkspaceSurface(e.target)) {
    e.preventDefault()
    execCommandInsert(cyr)
  }
}

function handleDrop(e: DragEvent): void {
  if (!enabled) return
  const text = e.dataTransfer?.getData("text/plain") ?? ""
  if (!text) return

  const cyr = transliterateLatinToCyrillic(reverseTransliterateCyrillicToLatin(text), {
    preserveCase: true,
    asciiHarmony: false,
  })

  if (isEditableElement(e.target)) {
    e.preventDefault()
    insertIntoActiveEditable(cyr, "insertFromDrop")
    return
  }

  if (isGoogleWorkspaceSurface(e.target)) {
    e.preventDefault()
    execCommandInsert(cyr)
  }
}

function addListeners(): void {
  document.addEventListener("beforeinput", handleBeforeInput as EventListener, true)
  document.addEventListener("keydown", handleKeydown, true)
  document.addEventListener("paste", handlePaste, true)
  document.addEventListener("drop", handleDrop, true)
}

;(function bootstrap() {
  const g = window as any
  if (g.__kirilleerInjected === true) return
  g.__kirilleerInjected = true
  addListeners()
  console.log("kirilleer injected")
    try {
    window.postMessage({ __kirilleer: true, type: "ready" }, "*")
  } catch {}
})()

// Receive enabled flag from content script
window.addEventListener("message", (ev: MessageEvent) => {
  const data = ev.data as any
  if (!data || data.__kirilleer !== true) return
  if (data.type === "setEnabled") {
    enabled = !!data.value
  }
})
