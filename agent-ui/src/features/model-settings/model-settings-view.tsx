"use client"
import { safeEndpoint, useRecordDraft } from "@/features/drafts/use-record-draft"

import * as React from "react"
import { BotIcon, PlusIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { RadioGroup, RadioGroupItem } from "@/components/motion/radio"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

import {
  createModelProfile,
  deleteModelProfile,
  emptyModelCapabilityCatalog,
  listModelProfiles,
  setDefaultModelProfile,
  updateModelProfile,
  type ModelCapabilityCatalog,
  type ModelProfileCreateInput,
  type ModelProfileSummary,
} from "./model-profile-api"
import { ModelProfileEditor } from "./model-profile-editor"
import { useModelConnectionTest } from "./use-model-connection-test"
import type {
  ModelSettingsBusyAction,
  ModelSettingsFeedback,
  ProfileDraft,
} from "./model-settings.types"

const emptyProfileDraft: ProfileDraft = {
  label: "",
  baseUrl: "",
  authToken: "",
  defaultModel: null,
  imageUnderstandingModel: null,
  imageGenerationModel: null,
  imageEditModel: null,
  classifierApi: null,
  classifierModel: null,
  classifierProfileId: null,
  modelCapabilities: emptyModelCapabilityCatalog(),
}

function profileToDraft(profile: ModelProfileSummary): ProfileDraft {
  return {
    label: profile.label,
    baseUrl: profile.baseUrl,
    authToken: "",
    defaultModel: profile.defaultModel,
    imageUnderstandingModel: profile.imageUnderstandingModel,
    imageGenerationModel: profile.imageGenerationModel,
    imageEditModel: profile.imageEditModel,
    classifierApi: profile.classifierApi,
    classifierModel: profile.classifierModel,
    classifierProfileId: profile.classifierProfileId,
    modelCapabilities: profile.modelCapabilities,
  }
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

function profileIsReady(profile: ModelProfileSummary) {
  return Boolean(profile.baseUrl && profile.authTokenSet && profile.defaultModel)
}

function savedProfileMatchesDraft(profile: ModelProfileSummary, draft: ProfileDraft) {
  return (
    profile.defaultModel === draft.defaultModel &&
    profile.baseUrl === draft.baseUrl.trim() &&
    !draft.authToken.trim()
  )
}

function ProfileRailSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="flex items-center gap-2 px-2.5 py-2">
          <Skeleton className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-2.5 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  )
}

function EditorSkeleton() {
  return (
    <div className="flex max-w-2xl flex-col gap-6" aria-hidden="true">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-3 w-52" />
      </div>
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex flex-col gap-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
    </div>
  )
}

export function ModelSettingsView() {
  const { t } = useTranslation()
  const [profiles, setProfiles] = React.useState<ModelProfileSummary[]>([])
  const [defaultProfileId, setDefaultProfileId] = React.useState<string | null>(
    null
  )
  const [selectedProfileId, setSelectedProfileId] = React.useState<
    string | null
  >(null)
  const [isCreating, setIsCreating] = React.useState(false)
  const [draft, setDraft] = React.useState<ProfileDraft>(emptyProfileDraft)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [busyAction, setBusyAction] =
    React.useState<ModelSettingsBusyAction>(null)
  const [settingDefault, setSettingDefault] = React.useState(false)
  const [feedback, setFeedback] =
    React.useState<ModelSettingsFeedback | null>(null)
  const selectedProfile =
    profiles.find((profile) => profile.id === selectedProfileId) ?? null
  const {
    canTest,
    handleTest,
    invalidateConnectionTest,
    isConnectionVerified,
    loadSavedProfileModels,
    modelIds,
    resetConnectionTest,
    testFeedback,
    testStatus,
  } = useModelConnectionTest({
    busyAction,
    draft,
    hasSavedAuthToken: selectedProfile?.authTokenSet ?? false,
    isCreating,
    selectedProfileId,
    setDraft,
  })

  const selectProfile = React.useCallback((profile: ModelProfileSummary) => {
    setSelectedProfileId(profile.id)
    setIsCreating(false)
    setDraft(profileToDraft(profile))
    resetConnectionTest([
      profile.defaultModel,
      profile.imageUnderstandingModel,
      profile.imageGenerationModel,
      profile.imageEditModel,
    ])
    loadSavedProfileModels(profile.id, profile.baseUrl)
    setFeedback(null)
  }, [loadSavedProfileModels, resetConnectionTest])

  const startCreating = React.useCallback(() => {
    setSelectedProfileId(null)
    setIsCreating(true)
    setDraft(emptyProfileDraft)
    resetConnectionTest()
    setFeedback(null)
  }, [resetConnectionTest])

  const loadProfiles = React.useCallback(
    async (preferredProfileId?: string, showLoading = false) => {
      if (showLoading) {
        setLoading(true)
      }
      setLoadError(null)

      try {
        const collection = await listModelProfiles()
        setProfiles(collection.profiles)
        setDefaultProfileId(collection.defaultProfileId)

        if (collection.profiles.length === 0) {
          startCreating()
          return
        }

        const nextProfile =
          collection.profiles.find(
            (profile) => profile.id === preferredProfileId
          ) ??
          collection.profiles.find(
            (profile) => profile.id === collection.defaultProfileId
          ) ??
          collection.profiles[0]

        selectProfile(nextProfile)
      } catch (error) {
        setLoadError(
          getErrorMessage(error, t("settings.models.loadFailed"))
        )
      } finally {
        if (showLoading) {
          setLoading(false)
        }
      }
    },
    [selectProfile, startCreating, t]
  )

  React.useEffect(() => {
    void loadProfiles(undefined, true)
  }, [loadProfiles])

  const updateCatalog = React.useCallback((catalog: ModelCapabilityCatalog) => {
    setDraft((currentDraft) => ({ ...currentDraft, modelCapabilities: catalog }))
    if (selectedProfileId) {
      setProfiles((current) =>
        current.map((profile) =>
          profile.id === selectedProfileId
            ? { ...profile, modelCapabilities: catalog }
            : profile
        )
      )
    }
  }, [selectedProfileId])

  const recovery = useRecordDraft<Partial<ProfileDraft>>("profile", isCreating ? "new" : selectedProfileId ?? undefined,
    saved => setDraft(current => ({ ...current, ...saved, authToken: current.authToken })), { scope: "settings" })
  const updateDraft = React.useCallback(
    <Key extends keyof ProfileDraft>(key: Key, value: ProfileDraft[Key]) => {
      if (key === "baseUrl" || key === "authToken") {
        invalidateConnectionTest()
      }

      const next = { ...draft, [key]: value }
      setDraft(next)
      if (key !== "authToken") {
        const { authToken: _secret, ...safe } = next
        recovery.save({ ...safe, baseUrl: safeEndpoint(safe.baseUrl) })
      }
      setFeedback(null)
    },
    [draft, invalidateConnectionTest, recovery]
  )

  const createInput = React.useCallback(
    (): ModelProfileCreateInput => ({
      label: draft.label.trim(),
      baseUrl: draft.baseUrl.trim(),
      authToken: draft.authToken.trim(),
      defaultModel: draft.defaultModel?.trim() || null,
      imageUnderstandingModel:
        draft.imageUnderstandingModel?.trim() || null,
      imageGenerationModel: draft.imageGenerationModel?.trim() || null,
      imageEditModel: draft.imageEditModel?.trim() || null,
      classifierApi: draft.classifierApi,
      classifierModel: draft.classifierModel?.trim() || null,
      classifierProfileId: draft.classifierProfileId,
      modelCapabilities: draft.modelCapabilities,
    }),
    [draft]
  )

  const handleSave = React.useCallback(async () => {
    setBusyAction("save")
    setFeedback(null)

    try {
      if (isCreating) {
        const createdProfile = await createModelProfile(createInput())
        recovery.clear()
        await loadProfiles(createdProfile.id)
        setFeedback({
          tone: "success",
          message: t("settings.models.profileCreated"),
        })
      } else if (selectedProfileId) {
        const updatedProfile = await updateModelProfile(selectedProfileId, {
          label: draft.label.trim(),
          baseUrl: draft.baseUrl.trim(),
          defaultModel: draft.defaultModel?.trim() || null,
          imageUnderstandingModel:
            draft.imageUnderstandingModel?.trim() || null,
          imageGenerationModel: draft.imageGenerationModel?.trim() || null,
          imageEditModel: draft.imageEditModel?.trim() || null,
          classifierApi: draft.classifierApi,
          classifierModel: draft.classifierModel?.trim() || null,
          classifierProfileId: draft.classifierProfileId,
          ...(draft.authToken.trim()
            ? { authToken: draft.authToken.trim() }
            : {}),
        })
        recovery.clear()
        await loadProfiles(updatedProfile.id)
        setFeedback({
          tone: "success",
          message: t("settings.models.profileSaved"),
        })
      }
    } catch (error) {
      setFeedback({
        tone: "error",
        message: getErrorMessage(error, t("settings.models.requestFailed")),
      })
    } finally {
      setBusyAction(null)
    }
  }, [createInput, draft, isCreating, loadProfiles, selectedProfileId, t, recovery])

  const handleSetDefault = React.useCallback(async (profileId: string) => {
    if (!profileId || profileId === defaultProfileId || settingDefault) {
      return
    }

    const previousDefaultId = defaultProfileId
    setSettingDefault(true)
    setDefaultProfileId(profileId)

    try {
      const result = await setDefaultModelProfile(profileId)
      setDefaultProfileId(result.default_profile_id)
    } catch (error) {
      setDefaultProfileId(previousDefaultId)
      setFeedback({
        tone: "error",
        message: getErrorMessage(error, t("settings.models.requestFailed")),
      })
    } finally {
      setSettingDefault(false)
    }
  }, [defaultProfileId, settingDefault, t])

  const handleDelete = React.useCallback(async () => {
    if (!selectedProfileId) {
      return
    }

    setBusyAction("delete")
    setFeedback(null)

    try {
      await deleteModelProfile(selectedProfileId)
      await loadProfiles()
      setFeedback({
        tone: "success",
        message: t("settings.models.profileDeleted"),
      })
    } catch (error) {
      setFeedback({
        tone: "error",
        message: getErrorMessage(error, t("settings.models.requestFailed")),
      })
    } finally {
      setBusyAction(null)
    }
  }, [loadProfiles, selectedProfileId, t])

  const cancelCreating = React.useCallback(() => {
    const fallbackProfile =
      profiles.find((profile) => profile.id === defaultProfileId) ?? profiles[0]

    if (fallbackProfile) {
      selectProfile(fallbackProfile)
    }
  }, [defaultProfileId, profiles, selectProfile])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <aside
        className="flex max-h-36 min-h-0 w-full shrink-0 flex-col overflow-hidden md:max-h-none md:w-[182px] md:pr-4"
        aria-label={t("settings.models.profileListLabel")}
      >
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-medium">{t("settings.models.profiles")}</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("settings.models.addProfile")}
            onClick={startCreating}
          >
            <PlusIcon />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pr-1">
          {loading ? (
            <ProfileRailSkeleton />
          ) : loadError && profiles.length === 0 ? (
            <div className="flex flex-col items-start gap-2 px-1 py-2">
              <p className="text-xs text-destructive">{loadError}</p>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void loadProfiles(undefined, true)}
              >
                {t("settings.models.retry")}
              </Button>
            </div>
          ) : profiles.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {t("settings.models.noProfiles")}
            </p>
          ) : (
            <RadioGroup
              className="min-w-0 gap-1"
              aria-label={t("settings.models.setDefault")}
              value={defaultProfileId ?? ""}
              onValueChange={(profileId) => {
                void handleSetDefault(profileId)
              }}
            >
              {profiles.map((profile) => {
                const isSelected =
                  !isCreating && profile.id === selectedProfileId
                const draftBlocksDefault =
                  isSelected &&
                  !savedProfileMatchesDraft(profile, draft)
                const radioDisabled =
                  profile.id !== defaultProfileId &&
                  (!profileIsReady(profile) || draftBlocksDefault)

                return (
                  <div
                    key={profile.id}
                    className={cn(
                      "flex min-w-0 items-center gap-1 rounded-md py-1 pr-1.5 pl-1",
                      isSelected ? "bg-muted" : "hover:bg-muted/60"
                    )}
                  >
                    <RadioGroupItem
                      value={profile.id}
                      size="sm"
                      label={`${t("settings.models.setDefault")}: ${profile.label}`}
                      disabled={radioDisabled}
                      className="shrink-0 gap-0 [&>span]:sr-only"
                    />
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      aria-pressed={isSelected}
                      onClick={() => selectProfile(profile)}
                    >
                      <BotIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate text-sm">{profile.label}</span>
                    </button>
                  </div>
                )
              })}
            </RadioGroup>
          )}
        </div>
      </aside>

      <Separator className="my-3 md:hidden" />
      <Separator orientation="vertical" className="hidden md:block" />

      <section
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-1 pt-1 md:pr-4 md:pl-5"
        aria-label={t("settings.models.profileEditorLabel")}
      >
        {loading ? (
          <EditorSkeleton />
        ) : loadError && profiles.length === 0 && !isCreating ? null : (
          <ModelProfileEditor
            busyAction={busyAction}
            canTest={canTest}
            draft={draft}
            feedback={feedback}
            isCreating={isCreating}
            isConnectionVerified={isConnectionVerified}
            isDefault={
              selectedProfileId !== null &&
              selectedProfileId === defaultProfileId
            }
            modelIds={modelIds}
            profile={selectedProfile}
            profilesExist={profiles.length > 0}
            profiles={profiles}
            testFeedback={testFeedback}
            testStatus={testStatus}
            onCancel={cancelCreating}
            onDelete={() => void handleDelete()}
            onCatalogChange={updateCatalog}
            onDraftChange={updateDraft}
            onSave={() => void handleSave()}
            onTest={handleTest}
          />
        )}
      </section>
    </div>
  )
}
