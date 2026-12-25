import { useIsLoggedIn } from "@follow/store/user/hooks"
import { useQuery } from "@tanstack/react-query"

import { followApi } from "~/lib/api-client"
import { useCloudAI } from "~/lib/desktop-byok"

export const useAIConfiguration = () => {
  const loggedIn = useIsLoggedIn()
  return useQuery({
    enabled: useCloudAI() && (!window.electron || loggedIn),
    queryKey: ["aiConfiguration"],
    queryFn: async () => {
      return followApi.ai.config()
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
}
