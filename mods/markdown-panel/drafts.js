// By adbl (https://github.com/adbl), after the DraftBook in Kanso's edit.js
// (https://github.com/jlopezlira/herdr-kanso). Apache-2.0.
// Unsaved edits of a panel that went away before they could be saved, kept until Herdr quits
// or the mod reloads, so the next panel showing that file gets them back.
const drafts = new Map();

const keyOf = (path, on) => `${on ?? ""}\0${path}`;

export const keepDraft = (path, on, draft) => drafts.set(keyOf(path, on), draft);

export const takeDraft = (path, on) => {
  const key = keyOf(path, on), draft = drafts.get(key) ?? null;
  drafts.delete(key);
  return draft;
};
