// Desktop i18n type contract.
//
// `Translations` is the single source of truth for every translatable string
// surface. Fully translated locale files may satisfy this interface directly;
// partial locales should use `defineLocale()` so missing desktop-only strings
// fall back to English while new keys remain type-checked.

import type { RepeatRule } from '@/lib/repeat'

export type Locale = 'en' | 'ru' | 'zh' | 'zh-hant' | 'ja'

interface ModeOptionCopy {
  label: string
  description: string
}

interface AuxTaskCopy {
  label: string
  hint: string
}

type CaptureMode = 'ask' | 'card' | 'note'

export interface Translations {
  common: {
    apply: string
    back: string
    save: string
    saving: string
    cancel: string
    change: string
    choose: string
    clear: string
    close: string
    collapse: string
    confirm: string
    connect: string
    connecting: string
    continue: string
    copied: string
    copy: string
    copyFailed: string
    delete: string
    docs: string
    done: string
    error: string
    failed: string
    free: string
    loading: string
    notSet: string
    refresh: string
    remove: string
    replace: string
    retry: string
    run: string
    send: string
    set: string
    skip: string
    update: string
    on: string
    off: string
  }

  boot: {
    ready: string
    desktopBootFailedWithMessage: (message: string) => string
    steps: {
      connectingGateway: string
      loadingSettings: string
      loadingSessions: string
      startingDesktopConnection: string
      startingHermesDesktop: string
    }
    errors: {
      backgroundExited: string
      backgroundExitedDuringStartup: string
      backendStopped: string
      desktopBootFailed: string
      gatewaySignInRequired: string
      ipcBridgeUnavailable: string
    }
    failure: {
      title: string
      description: string
      remoteTitle: string
      remoteDescription: string
      retry: string
      repairInstall: string
      useLocalGateway: string
      openLogs: string
      repairHint: string
      remoteSignInHint: string
      hideRecentLogs: string
      showRecentLogs: string
      signedInTitle: string
      signedInMessage: string
      signInIncompleteTitle: string
      signInIncompleteMessage: string
      signInFailed: string
      signInToRemoteGateway: string
      signInWithProvider: (provider: string) => string
      identityProvider: string
    }
  }

  notifications: {
    region: string
    hide: string
    show: string
    more: (count: number) => string
    clearAll: string
    dismiss: string
    details: string
    copyDetail: string
    copyDetailFailed: string
    backendOutOfDateTitle: string
    backendOutOfDateMessage: string
    updateHermes: string
    updateReadyTitle: string
    updateReadyMessage: (count: number) => string
    seeWhatsNew: string
    errors: {
      elevenLabsNeedsKey: string
      elevenLabsRejectedKey: string
      methodNotAllowed: string
      microphonePermission: string
      openaiRejectedApiKey: string
      openaiRejectedApiKeyWithStatus: (status: string) => string
      openaiTtsNeedsKey: string
    }
    voice: {
      configureSpeechToText: string
      couldNotStartSession: string
      microphoneAccessDenied: string
      microphoneConstraintsUnsupported: string
      microphoneFailed: string
      microphoneInUse: string
      microphonePermissionDenied: string
      microphoneStartFailed: string
      microphoneUnsupported: string
      noMicrophone: string
      noSpeechDetected: string
      playbackFailed: string
      recordingFailed: string
      transcriptionFailed: string
      transcriptionUnavailable: string
      tryRecordingAgain: string
      unavailable: string
    }
    // Native OS notification copy (titles + generic fallback bodies). Dynamic
    // bodies (the agent's reply, a command, an error) are passed through raw.
    native: {
      approvalTitle: string
      approveAction: string
      rejectAction: string
      inputTitle: string
      inputBody: string
      turnDoneTitle: string
      turnDoneBody: string
      turnErrorTitle: string
      backgroundDoneTitle: string
      cronDoneTitle: (job: string) => string
      cronFailedTitle: (job: string) => string
      cronOpen: string
      budgetTitle: string
      budgetBody: string
      backgroundFailedTitle: string
    }
  }

  titlebar: {
    hideSidebar: string
    showSidebar: string
    search: string
    searchTitle: string
    swapSidebarSides: string
    swapSidebarSidesTitle: string
    hideRightSidebar: string
    showRightSidebar: string
    muteHaptics: string
    unmuteHaptics: string
    openSettings: string
    openKeybinds: string
  }

  /** The small window opened from any program. */
  quickCapture: {
    modes: Record<CaptureMode, string>
    placeholders: Record<CaptureMode, string>
    submit: Record<CaptureMode, string>
    saved: Record<CaptureMode, string>
    switchHint: (keys: string) => string
    noNotesFolder: (direction: string) => string
    failed: string
  }

  keybinds: {
    title: string
    subtitle: (open: string) => string
    rebind: string
    reset: string
    resetAll: string
    pressKey: string
    set: string
    conflictWith: (label: string) => string
    anyApp: string
    quickCapture: string
    turnOff: string
    needsModifier: string
    takenBySystem: string
    categories: Record<string, string>
    actions: Record<string, string>
  }

  language: {
    label: string
    description: string
    saving: string
    saveError: string
    switchTo: string
    searchPlaceholder: string
    noResults: string
  }

  settings: {
    closeSettings: string
    exportConfig: string
    importConfig: string
    resetToDefaults: string
    resetConfirm: string
    exportFailed: string
    resetFailed: string
    nav: {
      providers: string
      providerAccounts: string
      providerApiKeys: string
      gateway: string
      apiKeys: string
      keysTools: string
      keysSettings: string
      mcp: string
      archivedChats: string
      help: string
      about: string
      backup: string
      localApi: string
      memory: string
      notifications: string
    }
    help: {
      /** Shown when the manual is in another language than the interface; else empty */
      language: string
      nothing: string
      search: string
      sections: string
      setup: string
    }
    diary: {
      name: string
      title: string
      intro: string
      count: (count: number) => string
      consulted: (count: number) => string
      expectations: (waiting: number, cameTrue: number, refuted: number) => string
      open: (count: number) => string
      move: string
      missing: string
      failed: string
    }
    memoryEditor: {
      add: string
      addPlaceholder: string
      approve: string
      blocked: string
      cancel: string
      chars: (used: number, limit: number) => string
      delete: string
      deleteConfirm: string
      disabled: string
      edit: string
      empty: string
      failed: string
      intro: string
      memoryTitle: string
      memoryHint: string
      nudge: (interval: number) => string
      origin: (origin: string) => string
      pendingHint: string
      pendingTitle: string
      reject: string
      save: string
      title: string
      userHint: string
      userTitle: string
      approvalOn: string
    }
    backup: {
      title: string
      intro: string
      remote: string
      loadFailed: string
      saveFailed: string
      last: (when: string) => string
      never: string
      failed: (when: string, why: string) => string
      errors: Record<string, string>
      copyNow: string
      copying: string
      weekly: string
      weeklyHint: string
      folder: string
      sameDisk: string
      folderHint: string
      chooseFolder: string
      resetFolder: string
      notes: string
      noNotes: string
      copies: string
      empty: string
      kinds: Record<string, string>
      noteCount: (count: number) => string
      leftOut: (count: number) => string
      reveal: string
      restore: string
      fromFile: string
      restoreTitle: string
      restoreIntro: string
      notesHint: string
      restoreNotes: string
      allHint: string
      restoreAll: string
      restoring: string
      restoreFailed: string
      notesRestored: (count: number) => string
      notesAllThere: string
      noNotesInCopy: string
      notesAside: (count: number) => string
      restored: string
      restoredHint: string
      overdue: string
      overdueHint: string
      open: string
      notesCopy: {
        title: string
        intro: string
        loadFailed: string
        saveFailed: string
        target: string
        targetHint: string
        save: string
        every: string
        hours: (count: number) => string
        copyNow: string
        copying: string
        last: (when: string) => string
        never: string
        off: string
        failed: (when: string, why: string) => string
        errors: Record<string, string>
      }
    }
    localApi: {
      copy: string
      debugEndpoint: string
      debugEndpointHint: string
      debugExample: string
      docs: string
      example: string
      exampleTail: string
      fileHint: string
      intro: string
      networkWarning: string
      newToken: string
      newTokenConfirm: string
      port: string
      portApply: string
      restartButton: string
      restartNeeded: string
      saveFailed: string
      statusNoGateway: string
      statusOff: string
      statusOn: (url: string) => string
      statusStarting: string
      title: string
      toggle: string
      token: string
    }
    notifications: {
      title: string
      intro: string
      enableAll: string
      enableAllDesc: string
      focusedHint: string
      kinds: Record<
        'approval' | 'backgroundDone' | 'cronDone' | 'input' | 'turnDone' | 'turnError',
        { label: string; description: string }
      >
      test: string
      testTitle: string
      testBody: string
      testSent: string
      testUnsupported: string
      completionSoundTitle: string
      completionSoundDesc: string
      completionSoundPreview: string
    }
    sections: Record<string, string>
    searchPlaceholder: Record<'about' | 'config' | 'gateway' | 'keys' | 'mcp' | 'sessions', string>
    modeOptions: Record<'light' | 'dark' | 'system', ModeOptionCopy>
    appearance: {
      /** Descriptions of the built-in themes by name. */
      themeDescriptions: Record<string, string>
      title: string
      intro: string
      colorMode: string
      colorModeDesc: string
      toolViewTitle: string
      toolViewDesc: string
      translucencyTitle: string
      translucencyDesc: string
      product: string
      productDesc: string
      technical: string
      technicalDesc: string
      themeTitle: string
      themeDesc: string
      themeProfileNote: (profile: string) => string
      installTitle: string
      installDesc: string
      installPlaceholder: string
      installButton: string
      installing: string
      installError: string
      installed: (name: string) => string
      removeTheme: string
      importedBadge: string
    }
    fieldLabels: Record<string, string>
    fieldDescriptions: Record<string, string>
    /** Labels of select options by `<config key>.<option>`; an option without an entry shows its own name. */
    optionLabels: Record<string, string>
    /** Completion sound names by variant id; without an entry the built-in English name is used. */
    completionSounds: Record<string, string>
    uninstall: {
      title: string
      checking: string
      confirmTitle: string
      removes: (what: string) => string
      app: string
      uninstalling: string
      confirm: string
      heading: string
      intro: string
      startFailed: string
      modes: Record<'full' | 'gui' | 'lite', { title: string; description: string; consequence: string }>
    }
    memoryProvider: {
      loading: string
      loadFailed: string
      title: (label: string) => string
      saved: (label: string) => string
      savedMessage: string
      saveFailed: (label: string) => string
      fieldSet: (label: string) => string
      fieldNotSet: (label: string) => string
      keepValue: string
    }
    about: {
      heading: string
      version: (value: string) => string
      versionUnavailable: string
      updates: string
      checkNow: string
      checking: string
      seeWhatsNew: string
      releaseNotes: string
      onLatest: string
      installing: string
      cantUpdate: string
      cantReach: string
      tapCheck: string
      updateReady: (count: number) => string
      lastChecked: (age: string) => string
      justNowSuffix: string
      automaticUpdates: string
      automaticUpdatesDesc: string
      branchCommit: (branch: string, commit: string) => string
      never: string
      justNow: string
      minAgo: (count: number) => string
      hoursAgo: (count: number) => string
      daysAgo: (count: number) => string
    }
    config: {
      none: string
      noneParen: string
      notSet: string
      commaSeparated: string
      loading: string
      emptyTitle: string
      emptyDesc: string
      failedLoad: string
      autosaveFailed: string
      imported: string
      invalidJson: string
    }
    credentials: {
      pasteKey: string
      pasteLabelKey: (label: string) => string
      optional: string
      enterValueFirst: string
      couldNotSave: string
      remove: string
      or: string
      escToCancel: string
      getKey: string
      saving: string
    }
    envActions: {
      actionsFor: (label: string) => string
      credentialActions: string
      docs: string
      hideValue: string
      revealValue: string
      replace: string
      set: string
      clear: string
    }
    gateway: {
      loading: string
      unavailableTitle: string
      unavailableDesc: string
      title: string
      envOverride: string
      intro: string
      appliesTo: string
      allProfiles: string
      defaultConnection: string
      profileConnection: (profile: string) => string
      envOverrideTitle: string
      envOverrideDesc: string
      localTitle: string
      localDesc: string
      remoteTitle: string
      remoteDesc: string
      remoteUrlTitle: string
      remoteUrlDesc: string
      probing: string
      probeError: string
      signedIn: string
      signIn: string
      signOut: string
      signInWith: (provider: string) => string
      authTitle: string
      authSignedInPassword: string
      authSignedInOauth: string
      authNeedsPassword: string
      authNeedsOauth: (provider: string) => string
      tokenTitle: string
      tokenDesc: string
      existingToken: (value: string) => string
      savedToken: string
      pasteSessionToken: string
      testRemote: string
      saveForRestart: string
      saveAndReconnect: string
      diagnostics: string
      diagnosticsDesc: string
      openLogs: string
      incompleteTitle: string
      incompleteSignIn: string
      incompleteToken: string
      incompleteSignInTest: string
      incompleteTokenTest: string
      enterUrlFirst: string
      restartingTitle: string
      savedTitle: string
      restartingMessage: string
      savedMessage: string
      connectedTo: (baseUrl: string, version?: string) => string
      reachableTitle: string
      signedOutTitle: string
      signedOutMessage: string
      failedLoad: string
      signInFailed: string
      signOutFailed: string
      testFailed: string
      applyFailed: string
      saveFailed: string
    }
    keys: {
      loading: string
      failedLoad: string
      empty: string
    }
    mcp: {
      loading: string
      failedLoad: string
      nameRequiredTitle: string
      nameRequiredMessage: string
      objectRequired: string
      invalidJson: string
      saveFailed: string
      removeFailed: string
      gatewayUnavailableTitle: string
      gatewayUnavailableMessage: string
      reloadedTitle: string
      reloadedMessage: string
      reloadFailed: string
      savedTitle: string
      savedMessage: (name: string) => string
      newServer: string
      reload: string
      reloading: string
      emptyTitle: string
      emptyDesc: string
      disabled: string
      editServer: string
      name: string
      serverJson: string
      remove: string
      saveServer: string
    }
    model: {
      loading: string
      appliesDesc: string
      provider: string
      model: string
      applying: string
      defaultsLabel: string
      reasoning: string
      reasoningOff: string
      defaultsFailed: string
      auxiliaryTitle: string
      resetAllToMain: string
      auxiliaryDesc: string
      expert: {
        askFirst: string
        asked: (count: number) => string
        failed: string
        intro: string
        perDay: string
        remove: string
        sameAsMain: string
        title: string
      }
      staleAuxiliary: (count: number, names: string, provider: string) => string
      otherProviders: string
      setToMain: string
      change: string
      autoUseMain: string
      providerDefault: string
      tasks: Record<string, AuxTaskCopy>
    }
    providers: {
      connectAccount: string
      haveApiKey: string
      intro: string
      connected: string
      collapse: string
      connectAnother: string
      otherProviders: string
      disconnect: string
      disconnectInTerminal: string
      removeConfirm: (provider: string) => string
      removeExternalGeneric: (provider: string) => string
      removeKeyManaged: (provider: string) => string
      removeTerminalConfirm: (provider: string, command: string) => string
      removeTerminalRunning: (provider: string) => string
      removedTitle: string
      removedMessage: (provider: string) => string
      failedRemove: (provider: string) => string
      noProviderKeys: string
      searchKeys: string
      noKeysMatch: string
      custom: {
        add: string
        addFailed: string
        apiKey: string
        apiKeyKeep: string
        apiKeyPlaceholder: string
        baseUrl: string
        cancel: string
        delete: string
        deleteConfirm: (name: string) => string
        deleteFailed: string
        detect: string
        detectFailed: string
        detectNone: string
        edit: string
        empty: string
        hint: string
        keyMissing: string
        keySaved: string
        models: string
        modelsCount: (count: number) => string
        modelsPlaceholder: string
        name: string
        namePlaceholder: string
        save: string
        saveFailed: string
        saved: string
        title: string
      }
      loading: string
    }
    sessions: {
      loading: string
      archivedTitle: string
      archivedIntro: string
      emptyArchivedTitle: string
      emptyArchivedDesc: string
      unarchive: string
      deletePermanently: string
      messages: (count: number) => string
      restored: string
      deleteConfirm: (title: string) => string
      defaultDirTitle: string
      defaultDirDesc: string
      defaultDirUpdated: string
      defaultsTo: (label: string) => string
      change: string
      choose: string
      clear: string
      notSet: string
      failedLoad: string
      unarchiveFailed: string
      deleteFailed: string
      updateDirFailed: string
      clearDirFailed: string
    }
    toolsets: {
      loadingConfig: string
      savedTitle: string
      savedMessage: (key: string) => string
      removedTitle: string
      removedMessage: (key: string) => string
      failedSave: (key: string) => string
      failedRemove: (key: string) => string
      failedReveal: (key: string) => string
      removeConfirm: (key: string) => string
      set: string
      notSet: string
      selectedTitle: string
      selectedMessage: (provider: string) => string
      failedSelect: (provider: string) => string
      failedLoad: string
      noProviderOptions: string
      noProviders: string
      ready: string
      nousIncluded: string
      noApiKeyRequired: string
      postSetupHint: (step: string) => string
      postSetupRun: string
      postSetupRunning: string
      postSetupStarting: string
      postSetupCompleteTitle: string
      postSetupCompleteMessage: (step: string) => string
      postSetupErrorTitle: string
      postSetupErrorMessage: (step: string) => string
      postSetupFailed: (step: string) => string
    }
  }

  skills: {
    tabSkills: string
    tabToolsets: string
    all: string
    searchSkills: string
    searchToolsets: string
    refresh: string
    refreshing: string
    loading: string
    noSkillsTitle: string
    noSkillsDesc: string
    noToolsetsTitle: string
    noToolsetsDesc: string
    noDescription: string
    configured: string
    needsKeys: string
    toolsetsEnabled: (enabled: number, total: number) => string
    configureToolset: (label: string) => string
    toggleToolset: (label: string) => string
    skillsLoadFailed: string
    toolsetsRefreshFailed: string
    skillEnabled: string
    skillDisabled: string
    skillsOn: string
    skillsOff: string
    skillsEnabled: (enabled: number, total: number) => string
    toggleAllSkills: (label: string) => string
    skillsChanged: (count: number) => string
    undo: string
    toolsetEnabled: string
    toolsetDisabled: string
    appliesToNewSessions: (name: string) => string
    failedToUpdate: (name: string) => string
  }

  agents: {
    close: string
    title: string
    subtitle: string
    emptyTitle: string
    emptyDesc: string
    running: string
    failed: string
    done: string
    streaming: string
    files: string
    moreFiles: (count: number) => string
    delegation: (index: number) => string
    workers: (count: number) => string
    workersActive: (count: number) => string
    agentsCount: (count: number) => string
    activeCount: (count: number) => string
    failedCount: (count: number) => string
    toolsCount: (count: number) => string
    filesCount: (count: number) => string
    updatedAgo: (age: string) => string
    ageNow: string
    ageSeconds: (seconds: number) => string
    ageMinutes: (minutes: number) => string
    ageHours: (hours: number) => string
    durationSeconds: (seconds: string) => string
    durationMinutes: (minutes: number, seconds: number) => string
    tokensK: (k: string) => string
    tokens: (value: number) => string
  }

  commandCenter: {
    close: string
    paletteTitle: string
    back: string
    searchPlaceholder: string
    goTo: string
    goToSession: string
    commandCenter: string
    appearance: string
    settings: string
    changeTheme: string
    changeColorMode: string
    installTheme: {
      title: string
      placeholder: string
      loading: string
      error: string
      empty: string
      install: string
      installing: string
      installed: string
      installs: (count: string) => string
    }
    settingsFields: string
    mcpServers: string
    archivedChats: string
    sections: Record<'sessions' | 'system' | 'usage', string>
    sectionDescriptions: Record<'sessions' | 'system' | 'usage', string>
    nav: Record<'newChat' | 'settings' | 'skills' | 'messaging' | 'artifacts', { title: string; detail: string }>
    sectionEntries: Record<'sessions' | 'system' | 'usage', { title: string; detail: string }>
    providerNavigate: string
    providerSessions: string
    refresh: string
    refreshing: string
    noResults: string
    pinSession: string
    unpinSession: string
    exportSession: string
    deleteSession: string
    noSessions: string
    gatewayRunning: string
    gatewayStopped: string
    hermesActiveSessions: (version: string, count: number) => string
    restartGateway: string
    gatewayRestartFailed: string
    updateHermes: string
    actionRunning: string
    actionDone: string
    actionFailed: string
    actionStartedWaiting: string
    loadingStatus: string
    recentLogs: string
    noLogs: string
    days: (count: number) => string
    statSessions: string
    statApiCalls: string
    statTokens: string
    statCost: string
    actualCost: (cost: string) => string
    loadingUsage: string
    noUsage: (period: number) => string
    retry: string
    dailyTokens: string
    input: string
    output: string
    noDailyActivity: string
    topSources: string
    noSourceUsage: string
    sourceCards: string
    sourceChats: (place: string) => string
    runs: (count: number) => string
    chats: (count: number) => string
    priceUnknown: string
    budget: {
      title: string
      spent: (spent: string) => string
      spentOf: (spent: string, limit: string) => string
      reached: (spent: string) => string
      hint: string
      limit: string
      noLimit: string
      saveFailed: string
      unpriced: (count: number) => string
    }
    topModels: string
    noModelUsage: string
    topSkills: string
    noSkillActivity: string
    actions: (count: string) => string
  }

  messaging: {
    search: string
    addPlatform: (count: number) => string
    loading: string
    loadFailed: string
    states: Record<string, string>
    unknown: string
    hintPendingRestart: string
    hintGatewayStopped: string
    tokenShared: string
    credentialsSet: string
    needsSetup: string
    gatewayStopped: string
    getCredentials: string
    openSetupGuide: string
    required: string
    recommended: string
    advanced: (count: number) => string
    noTokenNeeded: string
    enabled: string
    disabled: string
    unsavedChanges: string
    saving: string
    saveChanges: string
    saved: string
    replaceValue: string
    openDocs: string
    clearField: (key: string) => string
    enableAria: (name: string) => string
    disableAria: (name: string) => string
    platformEnabled: (name: string) => string
    platformDisabled: (name: string) => string
    restartToApply: string
    setupSaved: (name: string) => string
    restartToReconnect: string
    keyCleared: (key: string) => string
    setupUpdated: (name: string) => string
    failedUpdate: (name: string) => string
    failedSave: (name: string) => string
    failedClear: (key: string) => string
    mqtt: {
      rules: string
      rulesHint: string
      addRule: string
      editRule: string
      saveFailed: string
      topic: string
      topicHint: string
      badTopic: string
      name: string
      namePlaceholder: string
      actions: Record<'agent' | 'message' | 'script', string>
      actionHints: Record<'agent' | 'message' | 'script', string>
      prompt: string
      promptPlaceholder: string
      text: string
      textHint: string
      textPlaceholder: string
      script: string
      scriptHint: (dir: string) => string
      chooseScript: string
      filter: string
      filterHint: (dir: string) => string
      noFilter: string
      deliver: string
      deliverLocal: string
      deliverTopic: string
      deliverTopicHint: string
      cooldown: string
      cooldownHint: string
      onlyChanges: string
      allTools: string
      allToolsHint: string
      publish: string
      publishHint: string
      message: string
      lastMessage: string
      lastRun: string
      noMessages: string
      skipped: Record<string, string>
      runStates: Record<string, string>
      tryRule: string
      tryHint: string
      tryOffline: string
      run: string
      runFailed: string
      deleteTitle: (name: string) => string
      deleteHint: string
    }
    fieldCopy: Record<string, { label?: string; help?: string; placeholder?: string }>
    platformIntro: Record<string, string>
  }

  profiles: {
    close: string
    nameHint: string
    title: string
    count: (count: number) => string
    loading: string
    newProfile: string
    allProfiles: string
    showAllProfiles: string
    switchToProfile: (name: string) => string
    manageProfiles: string
    actionsFor: (name: string) => string
    color: string
    colorFor: (name: string) => string
    setColor: (color: string) => string
    autoColor: string
    noProfiles: string
    selectPrompt: string
    refresh: string
    refreshing: string
    default: string
    skills: (count: number) => string
    env: string
    defaultBadge: string
    rename: string
    copySetup: string
    copying: string
    modelLabel: string
    skillsLabel: string
    notSet: string
    soulDesc: string
    soulOptional: string
    soulPlaceholder: (mode: string) => string
    soulPlaceholderCloned: string
    soulPlaceholderEmpty: string
    unsavedChanges: string
    loadingSoul: string
    emptySoul: string
    saving: string
    saveSoul: string
    deleteTitle: string
    deleteDescPrefix: string
    deleteDescMid: string
    deleteDescSuffix: string
    deleting: string
    createDesc: string
    nameLabel: string
    cloneFrom: string
    cloneFromNone: string
    cloneFromDesc: string
    cloneFromDefault: string
    cloneFromDefaultDesc: string
    invalidName: (hint: string) => string
    nameRequired: string
    creating: string
    createAction: string
    renameTitle: string
    renameDescPrefix: string
    renameDescSuffix: string
    newNameLabel: string
    renaming: string
    created: string
    renamed: string
    deleted: string
    setupCopied: string
    soulSaved: string
    failedLoad: string
    failedDelete: string
    failedCopy: string
    failedLoadSoul: string
    failedSaveSoul: string
    failedCreate: string
    failedRename: string
  }

  cron: {
    events: {
      byTime: string
      byEvent: string
      short: string
      last: string
      sources: Record<'card' | 'feed' | 'file', string>
      fileText: (folder: string, kinds: string) => string
      feedText: (topic: string) => string
      cardText: (days: number, at: string) => string
      folder: string
      chooseFolder: string
      folderRequired: string
      kinds: string
      kindsPlaceholder: string
      deep: string
      topic: string
      topicPlaceholder: string
      topicHint: string
      days: string
      daysHint: string
      at: string
      actions: Record<'agent' | 'notice' | 'script', string>
      actionHints: Record<'agent' | 'notice' | 'script', string>
      promptRequired: string
      promptPlaceholders: Record<'card' | 'feed' | 'file', string>
      allTools: string
      allToolsHints: Record<'card' | 'feed' | 'file', string>
      notice: string
      noticePlaceholders: Record<'card' | 'feed' | 'file', string>
      noticeHints: Record<'card' | 'feed' | 'file', string>
      script: string
      chooseScript: string
      scriptRequired: string
      scriptHint: (folder: string) => string
      errors: Record<string, string>
    }
    blueprints: {
      failedLoad: string
      intro: string
      open: string
      required: (field: string) => string
      /** Catalog texts by their English text; a missing one is shown in English. */
      terms: Record<string, string>
      title: string
      turnOn: string
      where: string
    }
    close: string
    search: string
    loading: string
    states: Record<string, string>
    deliveryLabels: Record<string, string>
    scheduleLabels: Record<string, string>
    scheduleHints: Record<string, string>
    days: Record<string, string>
    dayFallback: (value: string) => string
    everyDayAt: (time: string) => string
    weekdaysAt: (time: string) => string
    everyDayOfWeekAt: (day: string, time: string) => string
    monthlyOnDayAt: (dayOfMonth: string, time: string) => string
    topOfHour: string
    everyHourAt: (minute: string) => string
    newCron: string
    emptyDescSearch: string
    emptyTitleNew: string
    emptyTitleSearch: string
    last: string
    next: string
    noRuns: string
    manage: string
    showRuns: string
    hideRuns: string
    runHistory: string
    actionsFor: (title: string) => string
    actionsTitle: string
    resume: string
    pause: string
    resumeTitle: string
    pauseTitle: string
    heldBack: (time: string) => string
    triggerNow: string
    edit: string
    deleteTitle: string
    deleteDescPrefix: string
    deleteDescSuffix: string
    deleting: string
    resumed: string
    paused: string
    triggered: string
    deleted: string
    created: string
    updated: string
    failedLoad: string
    failedUpdate: string
    failedTrigger: string
    failedDelete: string
    failedSave: string
    editTitle: string
    createTitle: string
    editDesc: string
    createDesc: string
    nameLabel: string
    namePlaceholder: string
    promptLabel: string
    promptPlaceholder: string
    frequencyLabel: string
    deliverLabel: string
    customScheduleLabel: string
    customPlaceholder: string
    customHint: string
    optional: string
    promptScheduleRequired: string
    saveChanges: string
    createAction: string
  }

  artifacts: {
    search: string
    refresh: string
    refreshing: string
    indexing: string
    tabAll: string
    tabImages: string
    tabFiles: string
    tabLinks: string
    noArtifactsTitle: string
    noArtifactsDesc: string
    failedLoad: string
    openFailed: string
    itemsImage: string
    itemsLink: string
    itemsFile: string
    itemsGeneric: string
    zero: string
    rangeOf: (start: number, end: number, total: number) => string
    goToPage: (itemLabel: string, page: number) => string
    colTitleLink: string
    colTitleFile: string
    colTitleDefault: string
    colLocationLink: string
    colLocationFile: string
    colLocationDefault: string
    colSession: string
    kindImage: string
    kindFile: string
    kindLink: string
    chat: string
    copyUrl: string
    copyPath: string
  }

  sidebar: {
    nav: Record<string, string>
    searchAria: string
    searchPlaceholder: string
    clearSearch: string
    noMatch: (query: string) => string
    results: string
    pinned: string
    sessions: string
    cronJobs: string
    groupAriaGrouped: string
    groupAriaUngrouped: string
    groupTitleGrouped: string
    groupTitleUngrouped: string
    allPinned: string
    shiftClickHint: string
    noWorkspace: string
    newSessionIn: (label: string) => string
    reorderWorkspace: (label: string) => string
    showMoreIn: (count: number, label: string) => string
    loading: string
    loadMore: string
    loadCount: (step: number) => string
    row: {
      pin: string
      unpin: string
      copyId: string
      export: string
      rename: string
      archive: string
      newWindow: string
      copyIdFailed: string
      actionsFor: (title: string) => string
      sessionActions: string
      sessionRunning: string
      needsInput: string
      waitingForAnswer: string
      handoffOrigin: (platform: string) => string
      renamed: string
      renameFailed: string
      renameTitle: string
      renameDesc: string
      untitledPlaceholder: string
      ageNow: string
      ageDay: string
      ageHour: string
      ageMin: string
    }
  }

  composer: {
    message: string
    wakingProfile: (profile: string) => string
    placeholderStarting: string
    placeholderReconnecting: string
    placeholderFollowUp: string
    newSessionPlaceholders: readonly string[]
    followUpPlaceholders: readonly string[]
    startVoice: string
    queueMessage: string
    secondPass: string
    secondPassOff: string
    secondPassOn: string
    steer: string
    stop: string
    send: string
    speaking: string
    transcribing: string
    thinking: string
    muted: string
    listening: string
    muteMic: string
    unmuteMic: string
    stopListening: string
    stopShort: string
    endConversation: string
    endShort: string
    stopDictation: string
    transcribingDictation: string
    voiceDictation: string
    lookupLoading: string
    lookupNoMatches: string
    lookupTry: string
    lookupOr: string
    commonCommands: string
    hotkeys: string
    helpFooter: string
    commandDescs: Record<string, string>
    hotkeyDescs: Record<string, string>
    attachUrlTitle: string
    attachUrlDesc: string
    urlPlaceholder: string
    urlHintPre: string
    attach: string
    queued: (count: number) => string
    attachmentOnly: string
    emptyTurn: string
    attachments: (count: number) => string
    editingInComposer: string
    editingQueuedInComposer: string
    queueEdit: string
    queueSendNext: string
    queueSend: string
    queueDelete: string
    queueStuckTitle: string
    queueStuckBody: string
    previewUnavailable: string
    previewLabel: (label: string) => string
    couldNotPreview: (label: string) => string
    removeAttachment: (label: string) => string
    dictating: string
    preparingAudio: string
    speakingResponse: string
    readingAloud: string
    themeSuggestions: string
    noMatchingThemes: string
    themeTryPre: string
    themeTryPost: string
    attachLabel: string
    files: string
    folder: string
    images: string
    pasteImage: string
    url: string
    promptSnippets: string
    tipPre: string
    tipPost: string
    snippetsTitle: string
    snippetsDesc: string
    snippets: Record<string, { label: string; description: string; text: string }>
    dropFiles: string
    dropSession: string
  }

  statusStack: {
    agents: string
    background: (count: number) => string
    subagents: (count: number) => string
    todos: (done: number, total: number) => string
    running: string
    stop: string
    dismiss: string
    exit: (code: number) => string
  }

  updates: {
    stages: Record<string, string>
    checking: string
    checkFailedTitle: string
    tryAgain: string
    notAvailableTitle: string
    unsupportedMessage: string
    connectionRetry: string
    latestBody: string
    latestBodyBackend: string
    allSetTitle: string
    availableTitle: string
    availableBody: string
    availableTitleBackend: string
    availableBodyBackend: string
    availableBodyNoChangelog: string
    updateNow: string
    maybeLater: string
    moreChanges: (count: number) => string
    manualTitle: string
    manualBody: string
    manualPickedUp: string
    copy: string
    copied: string
    done: string
    applyingBody: string
    applyingBodyBackend: string
    applyingClose: string
    errorTitle: string
    errorBody: string
    notNow: string
    changelog: {
      new: string
      fixed: string
      faster: string
      improved: string
      other: string
      inThisUpdate: string
      generic: string
    }
    applyStatus: {
      preparing: string
      pulling: string
      restarting: string
      notAvailable: string
      failed: string
      noReturn: string
    }
  }

  install: {
    stageStates: Record<string, string>
    oneTimeTitle: string
    unsupportedDesc: (platform: string) => string
    installCommand: string
    copyCommand: string
    viewDocs: string
    installTo: string
    retryAfterRun: string
    failedTitle: string
    settingUpTitle: string
    finishingTitle: string
    failedDesc: string
    activeDesc: string
    progress: (completed: number, total: number) => string
    currentStage: (stage: string) => string
    fetchingManifest: string
    error: string
    hideOutput: string
    showOutput: string
    lines: (count: number) => string
    noOutput: string
    cancelling: string
    cancelInstall: string
    transcriptSaved: string
    copiedOutput: string
    copyOutput: string
    reloadRetry: string
  }

  setup: {
    agent: string
    agentMore: string
    background: string
    backup: string
    changeable: string
    failed: string
    finish: string
    model: string
    modelChange: string
    modelConnect: string
    modelIs: (provider: string, model: string) => string
    modelLater: string
    more: Record<'automations' | 'expert' | 'help' | 'messaging' | 'notes', string>
    next: string
    nextStep: string
    notes: string
    privacy: string
    progress: (step: number, total: number) => string
    restore: string
    resume: string
    resumeHint: string
    search: string
    searchReady: string
    set: {
      backup: (folder: string) => string
      model: (name: string) => string
      notes: (folder: string) => string
      search: string
      searchComing: string
      tool: (name: string) => string
    }
    skipAll: string
    start: string
    steps: Record<'agent' | 'backup' | 'done' | 'model' | 'notes' | 'test', string>
    test: string
    testFailed: string
    testOk: string
    testRun: string
    title: string
    tools: Record<'apple_calendar' | 'apple_mail', { hint: string; title: string }>
    wasSet: string
    welcome: string
  }
  onboarding: {
    headerTitle: string
    headerDesc: string
    preparingInstall: string
    starting: string
    lookingUpProviders: string
    collapse: string
    otherProviders: string
    haveApiKey: string
    chooseLater: string
    recommended: string
    connected: string
    featuredPitch: string
    openRouterPitch: string
    apiKeyOptions: Record<string, { short: string; description: string }>
    backToSignIn: string
    getKey: string
    replaceCurrent: string
    pasteApiKey: string
    ready: string
    connectedMessage: (provider: string) => string
    directAccess: (provider: string) => string
    startFailed: (error: string) => string
    pollingFailed: (error: string) => string
    enterEndpoint: string
    unreachable: (url: string) => string
    noServedModels: (url: string) => string
    stillUnreachable: (url: string) => string
    localEndpoint: string
    saveLabelFailed: (label: string) => string
    changeModelFailed: string
    localApiKeyPlaceholder: string
    couldNotSave: string
    connecting: string
    update: string
    flowSubtitles: Record<string, string>
    startingSignIn: (provider: string) => string
    verifyingCode: (provider: string) => string
    connectedProvider: (provider: string) => string
    connectedPicking: (provider: string) => string
    signInFailed: string
    pickDifferentProvider: string
    signInWith: (provider: string) => string
    openedBrowser: (provider: string) => string
    authorizeThere: string
    copyAuthCode: string
    pasteAuthCode: string
    reopenAuthPage: string
    autoBrowser: (provider: string) => string
    reopenSignInPage: string
    waitingAuthorize: string
    externalPending: (provider: string) => string
    signedIn: string
    deviceCodeOpened: (provider: string) => string
    reopenVerification: string
    copy: string
    defaultModel: string
    freeTier: string
    pro: string
    free: string
    price: (input: string, output: string) => string
    change: string
    startChatting: string
    docs: (provider: string) => string
  }

  modelPicker: {
    title: string
    current: string
    unknown: string
    search: string
    noModels: string
    addProvider: string
    loadFailed: string
    noAuthenticatedProviders: string
    pro: string
    proNeedsSubscription: string
    free: string
    freeTier: string
    priceTitle: string
  }

  modelVisibility: {
    title: string
    search: string
    noAuthenticatedProviders: string
    addProvider: string
  }

  shell: {
    resizePane: (id: string) => string
    windowControls: string
    paneControls: string
    appControls: string
    modelMenu: {
      /** Short effort labels by level; without an entry the English one is used. */
      efforts: Record<string, string>
      search: string
      noModels: string
      editModels: string
      refreshModels: string
      fast: string
      medium: string
    }
    modelOptions: {
      noOptions: string
      options: string
      thinking: string
      fast: string
      effort: string
      minimal: string
      low: string
      medium: string
      high: string
      max: string
      updateFailed: string
      fastFailed: string
    }
    gatewayMenu: {
      gateway: string
      connected: string
      connecting: string
      offline: string
      inferenceReady: string
      inferenceNotReady: string
      checkingInference: string
      disconnected: string
      openSystem: string
      connection: (label: string) => string
      recentActivity: string
      viewAllLogs: string
      messagingPlatforms: string
    }
    statusbar: {
      unknown: string
      restart: string
      update: string
      updateInProgress: string
      commitsBehind: (count: number, branch: string) => string
      desktopVersion: (version: string) => string
      backendVersion: (version: string) => string
      clientLabel: (version: string) => string
      backendLabel: (version: string) => string
      commit: (sha: string) => string
      branch: (branch: string) => string
      closeCommandCenter: string
      openCommandCenter: string
      showTerminal: string
      hideTerminal: string
      gateway: string
      gatewayReady: string
      gatewayNeedsSetup: string
      gatewayChecking: string
      gatewayConnecting: string
      gatewayOffline: string
      gatewayRestarting: string
      gatewayTitle: string
      agents: string
      closeAgents: string
      openAgents: string
      subagents: (count: number) => string
      failed: (count: number) => string
      running: (count: number) => string
      cron: string
      openCron: string
      turnRunning: string
      currentTurnElapsed: string
      contextUsage: string
      session: string
      runtimeSessionElapsed: string
      yoloOn: string
      yoloOff: string
      modelNone: string
      noModel: string
      switchModel: string
      openModelPicker: string
      modelTitle: (provider: string, model: string) => string
      providerModelTitle: (provider: string, model: string) => string
    }
  }

  rightSidebar: {
    aria: string
    panelsAria: string
    files: string
    terminal: string
    noFolderSelected: string
    changeCwdTitle: string
    remotePickerTitle: string
    remotePickerDescription: string
    remotePickerSelect: string
    folderTip: (cwd: string) => string
    openFolder: string
    refreshTree: string
    collapseAll: string
    previewUnavailable: string
    couldNotPreview: (path: string) => string
    noProjectTitle: string
    noProjectBody: string
    unreadableTitle: string
    unreadableBody: (error: string) => string
    emptyTitle: string
    emptyBody: string
    treeErrorTitle: string
    treeErrorBody: string
    tryAgain: string
    loadingTree: string
    loadingFiles: string
    terminalHide: string
    addToChat: string
  }

  preview: {
    tab: string
    closeTab: (label: string) => string
    closePane: string
    loading: string
    unavailable: string
    opening: string
    hide: string
    openPreview: string
    sourceLineTitle: string
    source: string
    renderedPreview: string
    unknownSize: string
    binaryTitle: string
    binaryBody: (label: string) => string
    largeTitle: string
    largeBody: (label: string, size: string) => string
    previewAnyway: string
    truncated: string
    noInlineTitle: string
    noInlineBody: (mimeType: string) => string
    console: {
      deselect: string
      select: string
      copyFailed: string
      copyEntry: string
      sendEntry: string
      messages: (count: number) => string
      resize: string
      title: string
      selected: (count: number) => string
      sendToChat: string
      copySelected: string
      copyAll: string
      copy: string
      clear: string
      empty: string
      promptHeader: string
      sentTitle: string
      sentMessage: (count: number) => string
    }
    web: {
      appFailedToBoot: string
      serverNotFound: string
      failedToLoad: string
      tryAgain: string
      restarting: string
      askRestart: string
      lookingRestart: (taskId: string) => string
      restartingTitle: string
      restartingMessage: string
      startRestartFailed: (message: string) => string
      restartFailed: string
      hideConsole: string
      showConsole: string
      hideDevTools: string
      openDevTools: string
      finishedRestarting: (message?: string) => string
      failedRestarting: (message: string) => string
      unknownError: string
      restartedTitle: string
      reloadingNow: string
      restartFailedTitle: string
      restartFailedMessage: string
      stillWorking: string
      workspaceReloading: string
      fileChanged: (url: string) => string
      filesChanged: (count: number, url: string) => string
      watchFailed: (message: string) => string
      moduleMimeDescription: string
      loadFailedConsole: (code: number | undefined, message: string) => string
      unreachableDescription: string
      openTarget: (url: string) => string
      fallbackTitle: string
    }
  }

  assistant: {
    thread: {
      loadingSession: string
      showEarlier: string
      loadingResponse: string
      thinking: string
      today: (time: string) => string
      yesterday: (time: string) => string
      copy: string
      refresh: string
      moreActions: string
      saveToNotes: string
      savedToNotes: string
      saveToNotesFailed: string
      revealNote: string
      branchNewChat: string
      dismissError: string
      readAloudFailed: string
      preparingAudio: string
      stopReading: string
      readAloud: string
      editMessage: string
      scrollToBottom: string
      stop: string
      restorePrevious: string
      restoreCheckpoint: string
      restoreFromHere: string
      restoreTitle: string
      restoreBody: string
      restoreConfirm: string
      restoreNext: string
      goForward: string
      sendEdited: string
      attachingFile: string
    }
    approval: {
      gatewayDisconnected: string
      sendFailed: string
      confirm: string
      run: string
      command: string
      moreOptions: string
      allowSession: string
      alwaysAllowMenu: string
      jumpToApproval: string
      reject: string
      alwaysTitle: string
      alwaysDescription: (pattern: string) => string
      alwaysAllow: string
    }
    clarify: {
      notReady: string
      gatewayDisconnected: string
      sendFailed: string
      loadingQuestion: string
      other: string
      placeholder: string
      shortcutSuffix: string
      back: string
      skip: string
      send: string
    }
    /** Action names by tool; a tool without an entry uses the built-in English one. */
    toolTitles: Record<string, { done: string; pending: string }>
    /** Result counters by singular English noun ("result", "file"); others stay in English. */
    toolCounts: Record<string, (count: number) => string>
    toolText: {
      running: (action: string) => string
      read: (target: string, done: boolean) => string
      open: (target: string, done: boolean) => string
      search: (query: string, done: boolean) => string
      command: (command: string, done: boolean) => string
      code: (code: string, done: boolean) => string
      navigated: string
      snapshotTaken: string
      snapshotStats: (buttons: number, links: number, inputs: number) => string
      topControls: (labels: string) => string
      clickedPage: string
      clickedRef: (ref: string) => string
      clicked: (target: string) => string
      field: (name: string) => string
      value: (value: string) => string
      filledInput: string
      query: (query: string) => string
      queriedWeb: string
      executed: string
      changedFile: string
      fetchedPage: string
      cronJobs: (count: number) => string
      cronNone: string
      cronSchedule: string
      cronRepeat: string
      cronDelivery: string
      cronNextRun: string
      details: string
      searchResults: string
      snapshotSummary: string
      commandOutput: string
      errorDetails: string
      error: string
      unsuccessful: string
      badStatus: (status: string) => string
      exitCode: (code: number) => string
    }
    tool: {
      code: string
      copyCode: string
      renderingImage: string
      copyOutput: string
      copyCommand: string
      copyContent: string
      copyUrl: string
      copyResults: string
      copyQuery: string
      copyFile: string
      copyPath: string
      outputAlt: string
      draft: string
      rawResponse: string
      copyActivity: string
      recoveredOne: string
      recoveredMany: (count: number) => string
      failedOne: string
      failedMany: (count: number) => string
      statusRunning: string
      statusError: string
      statusRecovered: string
      statusDone: string
    }
  }

  prompts: {
    gatewayDisconnected: string
    sudoSendFailed: string
    secretSendFailed: string
    sudoTitle: string
    sudoDesc: string
    sudoPlaceholder: string
    secretTitle: string
    secretDesc: string
    secretPlaceholder: string
  }

  desktop: {
    audioReadFailed: string
    sessionUnavailable: string
    createSessionFailed: string
    promptFailed: string
    providerCredentialRequired: string
    emptySlashCommand: string
    desktopCommands: string
    skillCommandsAvailable: (count: number) => string
    warningLine: (message: string) => string
    yoloArmed: string
    yoloOff: string
    yoloSystem: (active: boolean) => string
    yoloTitle: string
    yoloToggleFailed: string
    profileStatus: (current: string) => string
    unknownProfile: string
    noProfileNamed: (target: string, available: string) => string
    newChatsProfile: (name: string) => string
    setProfileFailed: string
    sttDisabled: string
    stopFailed: string
    regenerateFailed: string
    editFailed: string
    resumeFailed: string
    resumeStrandedTitle: string
    resumeStrandedBody: string
    resumeRetry: string
    nothingToBranch: string
    branchNeedsChat: string
    sessionBusy: string
    branchStopCurrent: string
    branchNoText: string
    branchTitle: string
    branchFailed: string
    deleteFailed: string
    archived: string
    archiveFailed: string
    sessionGone: string
    cwdChangeFailed: string
    cwdStagedTitle: string
    cwdStagedMessage: string
    modelSwitchFailed: string
    sessionExported: string
    sessionExportFailed: string
    imageSaved: string
    downloadStarted: string
    restartToUseSaveImage: string
    restartToSaveImages: string
    imageDownloadFailed: string
    openImage: string
    downloadImage: string
    savingImage: string
    imagePreviewFailed: string
    imageAttach: string
    imageWriteFailed: string
    imageAttachFailed: string
    attachImages: string
    clipboard: string
    noClipboardImage: string
    clipboardPasteFailed: string
    dropFiles: string
    slash: {
      /** Command descriptions by name; a command without an entry keeps its English one. */
      descriptions: Record<string, string>
      advanced: (command: string) => string
      messaging: (command: string) => string
      settings: (command: string) => string
      terminal: (command: string) => string
      modelPicker: (command: string) => string
      sessionPicker: (command: string) => string
      none: string
      skinList: string
      skinNext: string
      skinCurrent: string
      browseSessions: string
      titleSet: (title: string, queued: boolean) => string
      titleCleared: string
      sessionBusy: string
    }
    gatewayError: string
    openWindowFailed: string
    openNewWindowFailed: string
    addFiles: string
    addFolders: string
    attachPathFailed: (path: string) => string
    handoff: {
      pickPlatform: string
      success: (platform: string) => string
      systemNote: (platform: string) => string
      failed: (error: string) => string
      timedOut: string
    }
  }

  globalSearch: {
    reference: {
      add: string
      articles: (count: number) => string
      errors: Record<string, string>
      failed: string
      get: string
      intro: string
      missing: string
      opening: string
      remove: (title: string) => string
      snapshot: (date: string) => string
      title: string
      titlesOnly: string
    }
    documents: {
      open: string
      close: string
      intro: string
      add: string
      remove: (folder: string) => string
      missing: string
      fromNotes: string
      progress: (ready: number, waiting: number) => string
      looking: string
      ready: (count: number) => string
      waiting: (count: number) => string
      empty: (count: number) => string
      cloud: (count: number) => string
      pdfReader: string
      problems: (count: number) => string
      big: string
      pages: (list: string) => string
      failed: string
      openFailed: string
      errors: Record<string, string>
    }
    title: string
    placeholder: string
    hint: string
    nothing: string
    failed: string
    notesByName: string
    showAll: (count: number) => string
    searchFor: (query: string) => string
    sources: Record<'cards' | 'chats' | 'documents' | 'feeds' | 'notes', string>
  }
  directions: {
    calendar: {
      title: string
      connect: string
      connectHint: string
      disconnect: string
      settings: string
      loading: string
      denied: string
      openSettings: string
      retry: string
      failed: string
      free: string
      allDay: string
      untitled: string
      hideWeek: string
      showWeek: (count: number) => string
    }
    overdue: string
    today: string
    soon: string
    agents: string
    empty: string
    loadFailed: string
    mine: string
    openDirection: string
    refresh: string
    stuck: string
    title: string
    week: {
      tab: string
      title: string
      previous: string
      next: string
      summary: (done: number, added: number) => string
      discuss: string
      done: string
      quiet: string
      quietFor: (days: number) => string
      archived: (title: string) => string
      undo: string
      empty: string
      showAll: (count: number) => string
    }
  }
  feeds: {
    title: string
    search: string
    fetchNow: string
    fetching: string
    add: string
    addressPlaceholder: string
    groupPlaceholder: string
    addAction: string
    adding: string
    addFailed: string
    alreadyAdded: string
    importOpml: string
    exportOpml: string
    importFailed: string
    exportFailed: string
    manage: string
    unread: string
    all: string
    allFeeds: string
    noGroup: string
    empty: string
    nothingUnread: string
    noMatches: string
    markAllRead: string
    openLink: string
    saveToNotes: string
    savedToNotes: string
    saveFailed: string
    revealNote: string
    copyText: string
    closePreview: string
    noText: string
    loadFailed: string
    openFailed: string
    remove: string
    titleField: string
    groupField: string
    neverChecked: string
    checked: string
    close: string
    fetchedNew: (count: number) => string
    fetchErrors: (count: number) => string
    importResult: (added: number, skipped: number) => string
    removeConfirm: (title: string) => string
    unreadCount: (count: number) => string
    sortNewest: string
    sortRelevance: string
    interestsTitle: string
    interestsHint: string
    interestsPlaceholder: string
    interestsSave: string
    interestsSaved: string
    interestsNeedModel: string
    interestsFailed: string
    loadingText: string
    askAgent: string
    askPrompt: string
  }
  lookup: {
    addLink: string
    addText: string
    close: string
    failed: string
    hint: string
    inBrowser: string
    note: string
    nothing: string
    open: string
    reply: string
    search: string
    searching: string
    selected: string
    setup: string
    setupOpen: string
    snippetOnly: string
    title: string
    words: string
  }
  reader: {
    auto: string
    autoHint: string
    back: string
    close: string
    closeSearch: string
    contents: string
    larger: string
    loading: string
    next: string
    nextMatch: string
    nothing: string
    openIn: string
    previous: string
    previousMatch: string
    read: string
    search: string
    smaller: string
    wide: string
  }
  directionNotes: {
    writtenBy: (names: string) => string
    links: {
      linksTo: string
      linkedFrom: string
      similar: string
      missing: string
      link: string
      linkTitle: string
      linkFailed: string
      create: string
      createFailed: string
      back: string
      suggestions: string
      suggestionsHint: string
    }
    editor: {
      accept: string
      aiMenu: string
      applyToNote: string
      applyToSelection: string
      autoformat: string
      bold: string
      checkSpelling: string
      codeBlock: string
      commandName: string
      conflict: string
      customInstruction: string
      customPlaceholder: string
      deleteCommand: string
      diffSkipped: (count: number) => string
      done: string
      edit: string
      failed: string
      heading: string
      improveStyle: string
      italic: string
      list: string
      model: (name: string) => string
      noChanges: string
      readFailed: string
      reject: string
      reviewing: string
      run: string
      running: (done: number, total: number) => string
      save: string
      saveAsCommand: string
      saveFailed: string
      saved: string
      showPreview: string
      hidePreview: string
      stop: string
      stopped: string
      structure: string
      syncScroll: string
      truncated: string
      unsaved: string
      unsavedConfirm: string
      warnings: {
        code: (items: string) => string
        empty: string
        length: (percent: number) => string
        links: (items: string) => string
        numbers: (items: string) => string
        tags: (items: string) => string
      }
      yourCommands: string
    }
    changeFolder: string
    clearFilter: string
    filterByTag: string
    closePreview: string
    copyText: string
    previewFailed: string
    previewLoading: string
    previewTruncated: string
    semantic: string
    semanticFailed: string
    semanticInstall: (mb: number) => string
    semanticInstalling: (percent: null | number) => string
    semanticNone: string
    semanticPlaceholder: string
    semanticSearching: string
    semanticSetup: string
    chooseFailed: string
    chooseFolder: string
    chooseTitle: string
    empty: string
    hint: string
    loadFailed: string
    openFailed: string
    openInWriter: string
    refresh: string
    removeFolder: string
    reveal: string
    noMatches: string
    search: string
    title: string
    truncated: string
    learn: {
      button: string
      title: string
      hint: string
      tagged: string
      untagged: string
      close: string
      question: string
      key: string
      explicit: string
      implicit: string
      styleHint: string
      remove: string
      none: string
      propose: string
      proposing: string
      proposed: (kept: number, dropped: number, model: string) => string
      add: string
      save: (count: number) => string
      saving: string
      saved: (count: number) => string
      savedOn: (date: string) => string
      conflict: string
      problems: { empty: string; inQuestion: string; notInNote: string; tooLong: string }
    }
  }
  direction: {
    /** Card states by their board name; without an entry the name itself is shown. */
    statuses: Record<string, string>
    due: string
    dueToday: string
    dueTomorrow: string
    dueNextWeek: string
    dueRemove: string
    repeat: string
    repeatNever: string
    repeats: Record<RepeatRule, string>
    makeCard: string
    newCard: string
    newCardHint: string
    newCardAgentHint: string
    cardTitle: string
    cardDirection: string
    createCard: string
    cardCreated: string
    openBoard: string
    add: string
    moveToDirection: string
    noOtherDirections: string
    whyStuck: string
    attachFile: string
    openLetter: string
    openFile: string
    removeFile: string
    editComment: string
    deleteComment: string
    details: string
    descriptionPlaceholder: string
    agentResult: string
    comment: string
    commentPlaceholder: string
    moveUp: string
    moveDown: string
    archive: string
    archiveCompleted: (count: number) => string
    remind: string
    reminderWhen: string
    reminderDeliver: string
    reminderSet: string
    reminderRemove: string
    reminderPast: string
    reminderNeedsHome: string
    reminderNote: string
    actionFailed: string
    confirmDelete: string
    delete: string
    editHint: string
    hideCompleted: (count: number) => string
    markOpen: string
    showCompleted: (count: number) => string
    agent: string
    empty: string
    loadFailed: string
    markDone: string
    me: string
    openChat: string
    ownerAgent: string
    ownerMe: string
    placeholder: string
    retry: string
    startChat: string
  }
  errors: {
    genericFailure: string
    boundaryTitle: string
    boundaryDesc: string
    reloadWindow: string
    openLogs: string
  }

  ui: {
    search: {
      clear: string
    }
    pagination: {
      label: string
      previous: string
      previousAria: string
      next: string
      nextAria: string
    }
    sidebar: {
      title: string
      description: string
      toggle: string
    }
  }
}
