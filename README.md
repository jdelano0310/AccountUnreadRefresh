# Account Unread Refresh

A small Thunderbird add-on that keeps the **account rows** in **Unified Folders** mode showing the right unread status.

> **Note:** This add-on was written entirely by Claude (Anthropic's AI assistant), working from a problem description and screenshots provided by the repository owner. That includes all code, the icon and this README. The owner tested it in Thunderbird.

---

## The problem

In Thunderbird's **Unified Folders** folder-pane mode, each account's special folders (Inbox, Drafts, Sent, Archives, Spam, Trash) are pulled up into the combined "Unified" nodes at the top of the tree. Below those, each account still has its own row (in the example screenshot; Gmail, Comcast, Hotmail, …) listing its remaining folders.

When a collapsed account row decides whether to show as "has unread mail," it counts **every** folder in the account, including the Inbox that is now displayed under *Unified Inbox*.

What goes wrong:

1. New mail arrives in an account's Inbox, and the account row correctly shows as unread.
2. You read, delete or move that message from **Unified Inbox**.
3. Thunderbird updates the Inbox row and its parents *in the tree*. In this mode those parents are the Unified nodes, **not** the account row.
4. The account row is never told to recalculate, so it keeps showing unread mail that no longer exists.
5. The only way to clear it is to expand or collapse the account, which forces the row to redraw.

This add-on triggers that recalculation automatically.

<img width="272" height="786" alt="Screenshot 2026-12-11 043336" src="https://github.com/user-attachments/assets/6fb5baee-380a-49e0-bb61-3e104419e7be" />

---

## How it works

The add-on has two parts:

- **`background.js`**: a normal WebExtension background script. It starts the watcher and handles the toolbar button.
- **`implementation.js`**: an **Experiment API**, a privileged script that runs inside Thunderbird itself. It's needed because the standard add-on API can't reach the folder pane's rows.

### 1. Listening for unread changes

`implementation.js` registers an `nsIFolderListener` with Thunderbird's mail session:

```js
MailServices.mailSession.AddFolderListener(
  listener,
  Ci.nsIFolderListener.intPropertyChanged |
    Ci.nsIFolderListener.boolPropertyChanged
);
```

Thunderbird calls this listener whenever a folder property changes. The add-on ignores everything except the properties that affect the unread or new-mail display:

```js
const WATCHED = new Set(["TotalUnreadMessages", "BiffState", "NewMessages"]);
```

### 2. Mapping the folder to its account

Any folder that changes (usually an Inbox) belongs to an account. The add-on takes the folder's `rootFolder`, which is the folder behind the account row, and adds it to a pending set:

```js
const root = folder?.rootFolder;
pending.set(root.URI, root);
```

### 3. Batching and waiting

Reading or moving one message can fire several events in a row. Instead of reacting to each one, the add-on sets a short timer (300 ms). Every change in that window goes into one refresh, and the wait also lets Thunderbird finish its own updates before the add-on corrects the account rows.

```js
if (!timer) timer = setTimeout(flush, DELAY_MS);
```

### 4. Finding the account rows on screen

When the timer fires, the add-on visits every open folder pane:

- each main Thunderbird window (`mail:3pane`)
- each mail tab in that window (`gTabmail.tabInfo`)
- the tab's inner `about:3pane` document
- the `#folderTree` list in that document

It then checks every row (`<li>`) in the tree and keeps those whose folder URI matches one of the pending account roots. Rows for the same account in other folder modes (e.g. *All Folders*) are refreshed too, which does no harm.

### 5. Refreshing the row

For each matching row, the add-on calls the row's own update method, the same code Thunderbird runs when you expand or collapse it:

```js
row.updateUnreadMessageCount();
```

**Fallback:** If a future Thunderbird version renames or removes that method, the add-on logs a one-time warning and works the state out itself:

- a **collapsed** row uses the account's *deep* unread count (all child folders)
- an **expanded** row uses only the folder's own count
- the result is applied through the row's `unreadCount` property if it has one, otherwise by toggling the row's `unread` CSS class

### 6. Startup sweep

About two seconds after the add-on loads, it refreshes **every** account row once. This clears anything that went stale before the add-on was running.

### 7. Manual button

The toolbar button (**Refresh Unread**) calls the same full sweep on demand and logs how many rows it updated. It's a backup in case the automatic refresh ever misses a row.

### 8. Cleanup

When the add-on is disabled, removed or updated, `context.callOnClose` removes the folder listener and cancels any pending timer, so nothing is left running inside Thunderbird.

---

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Add-on metadata, toolbar button, and the Experiment API declaration |
| `schema.json` | Declares the Experiment's two functions: `start()` and `refreshAll()` |
| `background.js` | Starts the watcher and handles the toolbar button |
| `implementation.js` | The Experiment: folder listener, batching, row lookup and refresh |
| `icon.svg` | Toolbar and add-on icon |

---

## Installation

1. Zip the files above into an `.xpi`, with `manifest.json` at the top level of the zip, not inside a folder. Or use a prebuilt `.xpi` if one is provided.
2. In Thunderbird, open **Tools → Add-ons and Themes**.
3. Click the gear icon, choose **Install Add-on From File…**, and select the `.xpi`.
4. Accept the permission prompt. Experiment add-ons ask for full access because they run inside Thunderbird.

## Compatibility

- Declared range: Thunderbird **128 – 166**. Change `strict_max_version` in `manifest.json` to allow newer versions.
- Tested on Thunderbird **163.0b1**.
- The add-on uses Thunderbird internals (folder-pane rows, `nsIFolderListener`) that aren't a stable public API, so a future release could break it.

## Troubleshooting

Open the Error Console (**Ctrl+Shift+J**) and look for lines starting with `[Account Unread Refresh]`:

| Message | Meaning |
|---|---|
| `watching folder unread changes` | The add-on started normally. |
| `manual refresh: N account row(s) updated` | The toolbar button ran; `N` is how many rows it found. |
| `row.updateUnreadMessageCount() not found; using fallback` | Thunderbird changed the row's update method. The fallback is in use, and the code may need an update. |
| `could not refresh row …` | A specific row threw an error; the details follow the message. |
