import errors from "../../../locales/errors/en.json"

// Only numeric protocol values used by the MIT client SDK are needed.
export enum FeedViewType {
  All = -1,
  Articles = 0,
  SocialMedia = 1,
  Pictures = 2,
  Videos = 3,
  Audios = 4,
  Notifications = 5,
}

// Error handling only checks membership for numeric IDs. Two local messages
// are reserved for future server codes and are not part of SDK 0.3.99.
export const ExceptionCodeMap = {
  ...Object.fromEntries(
    Object.keys(errors)
      .filter((id) => id !== "13009" && id !== "13010")
      .map((id) => [id, id]),
  ),
  UnprocessableContent: 3,
  ActionRulesConflict: 12001,
  AIRateLimitExceeded: 15000,
}

// Unused re-exports required by the SDK entry point and removed by tree shaking.
export const ACHIEVEMENTS_TYPES = []
export const FEATURE_NAMES = []
export const SETTINGS_TABS = []
