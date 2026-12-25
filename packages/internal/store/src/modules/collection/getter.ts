import { useCollectionStore } from "./store"

export const isEntryStarred = (entryId: string): boolean => {
  return !!getEntryCollections(entryId)
}

export const getEntryCollections = (entryId: string) => {
  const state = useCollectionStore.getState()
  return (state.deviceStars ?? state.collections)[entryId]
}
