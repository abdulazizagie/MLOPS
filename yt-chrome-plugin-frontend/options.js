// options.js: saves or removes this person's YouTube Data API key in chrome.storage.local.
// The saved key is never shown, logged or put back into the field; the page only says whether one is saved.

const form = document.getElementById("key-form");
const input = document.getElementById("key");
const state = document.getElementById("state");
const removeButton = document.getElementById("remove");

async function showState(message) {
  const { ytApiKey } = await chrome.storage.local.get("ytApiKey");
  state.textContent = message || (ytApiKey ? "A key is saved in this browser." : "No key saved yet.");
  removeButton.disabled = !ytApiKey;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const key = input.value.trim();
  if (!key) { state.textContent = "Paste a key first."; input.focus(); return; }
  if (/\s/.test(key)) { state.textContent = "That has spaces in it. Copy the key again, on its own."; input.focus(); return; }
  await chrome.storage.local.set({ ytApiKey: key });
  input.value = "";
  showState("Key saved. Open a YouTube video and click the extension.");
});

removeButton.addEventListener("click", async () => {
  await chrome.storage.local.remove("ytApiKey");
  input.value = "";
  showState("Key removed from this browser.");
});

showState();
