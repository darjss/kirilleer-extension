import { render } from "solid-js/web";
import { createSignal, onCleanup, onMount } from "solid-js";
import browser from "webextension-polyfill";

const ENABLED_KEY = "enabled";

function App() {
    const [enabled, setEnabled] = createSignal<boolean>(false);

    async function refresh() {
        const { [ENABLED_KEY]: value } = await browser.storage.local.get(ENABLED_KEY);
        setEnabled(Boolean(value));
    }

    async function toggle() {
        const next = !enabled();
        await browser.storage.local.set({ [ENABLED_KEY]: next });
    }

    onMount(() => {
        void refresh();
        const handler = (changes: Record<string, browser.Storage.StorageChange>, area: string) => {
            if (area !== "local") return;
            if (Object.prototype.hasOwnProperty.call(changes, ENABLED_KEY)) {
                setEnabled(Boolean(changes[ENABLED_KEY].newValue));
            }
        };
        browser.storage.onChanged.addListener(handler);
        onCleanup(() => browser.storage.onChanged.removeListener(handler));
    });

    return (
        <div class="w-[320px] min-h-[200px] p-4 bg-neutral-900 text-white flex flex-col gap-4">
            <div class="flex items-center gap-2">
                <div class={`w-2.5 h-2.5 rounded-full ${enabled() ? "bg-emerald-500" : "bg-neutral-500"}`}></div>
                <h1 class="text-base font-semibold m-0">Mongolian Cyrillic Transliterator</h1>
            </div>

            <div class="flex items-center justify-between">
                <span class="text-sm opacity-80">Status</span>
                <span class="text-sm font-medium">{enabled() ? "On" : "Off"}</span>
            </div>

            <button
                class="inline-flex items-center justify-center rounded-md bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-sm font-semibold px-4 py-2 transition-colors"
                onClick={toggle}
            >
                {enabled() ? "Turn off" : "Turn on"}
            </button>

            <p class="text-xs opacity-70 m-0">
                Hotkey: Ctrl+Shift+M (Cmd+Shift+M on macOS)
            </p>
        </div>
    );
}

const root = document.getElementById("root");
if (root) {
    render(() => <App />, root);
}


