import { IN_ELECTRON } from "@follow/shared/constants"
import { useQuery } from "@tanstack/react-query"

import { useIsInMASReview } from "~/atoms/server-configs"
import { getProviders } from "~/lib/auth"
import { ipcServices } from "~/lib/client"

export interface AuthProvider {
  name: string
  id: string
  color: string
  icon: string
  icon64: string
  iconDark64?: string
}
export const useAuthProviders = () => {
  const isInMASReview = useIsInMASReview()
  return useQuery({
    queryKey: ["providers", isInMASReview],
    queryFn: async () => {
      const data =
        IN_ELECTRON && ipcServices
          ? await ipcServices.auth.loginProviders()
          : ((await getProviders()).data as Record<string, AuthProvider>)
      if (!data) throw new Error("Missing providers")
      if (isInMASReview) {
        if (data.credential) {
          return {
            credential: data.credential,
          }
        } else {
          return {}
        }
      } else {
        return data
      }
    },
  })
}
