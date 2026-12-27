import {createBrowserHistory} from 'history';

// Creating the history writes an index to the initial entry. Do that during
// bootstrap, before a late module load can race the first bookmark or reload.
export const browser=createBrowserHistory();
