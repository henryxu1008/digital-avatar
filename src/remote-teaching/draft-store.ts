import {createStore} from 'idb-keyval';

// Keep the installed database and key layout. All editors share the connection,
// while each feature appends its own path and actor to its storage key.
export const teachingDrafts=createStore('digital-avatar-remote-teaching-v1','drafts');
