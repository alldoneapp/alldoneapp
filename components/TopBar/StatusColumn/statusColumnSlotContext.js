import { createContext, useContext } from 'react'

// True inside a StatusColumnSlot whose content sits in the iPhone Duo's status-bar column. A button
// with a text label drops it there: the column is a 50px capsule, and "Link kopieren" beside its icon
// did not fit (2026-12-14). Kept in its own module so a button can ask without loading the column.
export const InStatusColumnSlotContext = createContext(false)

export const useInStatusColumnSlot = () => useContext(InStatusColumnSlotContext)
