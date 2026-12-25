/**
 * Day names for weekly group meetings (index = JS weekday, 0 = Sunday). A plain file on purpose:
 * server pages can't import values from a 'use client' file (Next turns them into client
 * references, and the page crashes with "Could not find the module ... in the React Client Manifest").
 */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
