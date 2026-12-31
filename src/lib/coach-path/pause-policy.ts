/**
 * Pause (Release 3): every exported server action, sorted by what a PAUSED coach may do with it.
 * The rule (QA 2026-12-27): while paused, a coach can't do anything that reaches another person or changes how,
 * when or where they meet. Still allowed: support messages to the team, their own courses, their own profile,
 * their own private tasks and time, and answering a check-in.
 *
 *   blocked - calls refuseIfPaused() (src/lib/coach-path/paused.ts), directly or through a guard in PAUSE_GUARDS
 *   allowed - a coach may call it, and it's fine while paused (reads, own records, team support)
 *   staff   - admins/sub-admins only; a coach can't call it at all
 *   others  - public pages, ambassadors or parents only
 *
 * pause-policy.test.ts fails when an exported action is missing here, listed twice, or marked blocked without
 * the check. A NEW ACTION MUST BE ADDED HERE.
 */
export type PauseClass = 'blocked' | 'allowed' | 'staff' | 'others'

/** Guards that call refuseIfPaused/pausedRefusalFor themselves, by file. tasks.editableTask only for tasks shared with someone else. */
export const PAUSE_GUARDS: Record<string, string[]> = {
  'src/lib/actions/event-plans.ts': ['gate'],
  'src/lib/actions/event-plan-budget.ts': ['gate'],
  'src/lib/actions/event-plan-contacts.ts': ['gate'],
  'src/lib/actions/event-plan-debrief.ts': ['gate'],
  'src/lib/actions/event-plan-files.ts': ['gate'],
  'src/lib/actions/event-plan-guests.ts': ['guestGate', 'guestAndGate', 'consentTarget'],
  'src/lib/actions/event-plan-run-of-show.ts': ['gate'],
  'src/lib/actions/event-plan-templates.ts': ['gate'],
  'src/lib/actions/coach-events.ts': ['coachGate'],
  'src/lib/actions/tasks.ts': ['editableTask'],
  'src/lib/event-plans/desk-server.ts': ['deskGate'],
}

export const PAUSE_POLICY: Record<string, Partial<Record<PauseClass, string[]>>> = {
  'src/app/(public)/email/[token]/actions.ts': {
    others: ['stopInvites'],
  },
  'src/lib/actions/admin-calendars.ts': {
    allowed: ['getCalendarEventsForUser', 'getCalendarsForUser'],
    staff: ['addCalendarEvent', 'addCalendarSlot', 'createAdminCalendar', 'deleteAdminCalendar', 'deleteCalendarEvent', 'deleteCalendarSlot', 'deleteRecurringEventSeries', 'getAdminCalendar', 'getAdminCalendarEvents', 'getAllAdminCalendars', 'getAvailableBizDevInterviewSlots', 'getAvailableOrientationSlots', 'getCalendarBookings', 'getEventSeriesInfo', 'getOrCreateBizDevInterviewCalendar', 'getOrCreateOrientationCalendar', 'getOrientationCalendarForAdmin', 'refreshCalendarData', 'scheduleBizDevInterviewFromCalendar', 'scheduleInterviewDirect', 'scheduleOrientationFromCalendar', 'updateAdminCalendar', 'updateBookingStatus', 'updateCalendarEvent', 'updateCalendarMeetingLink', 'updateCalendarSlot', 'updateRecurringEventSeries'],
    others: ['createPublicBooking', 'getAvailableDatesForMonth', 'getAvailableSlots', 'getPublicCalendarBySlug'],
  },
  'src/lib/actions/admin-tasks.ts': {
    staff: ['bulkUpdateTasks', 'exportAdminTasks', 'getAdminTasks'],
  },
  'src/lib/actions/admin-time.ts': {
    staff: ['adminDeleteEntry', 'adminUpdateEntry', 'createSharedProject', 'getEntryHistory', 'getTimesheet', 'updateProject'],
  },
  'src/lib/actions/ambassador-auth.ts': {
    blocked: ['createAmbassadorAccount'],
    others: ['getCoachesForAssignment', 'updateAmbassadorProfile'],
  },
  'src/lib/actions/ambassador-checklist.ts': {
    blocked: ['markCoachTalked'],
  },
  'src/lib/actions/ambassador-consent.ts': {
    others: ['confirmParentConsent', 'declineParentConsentForAmbassador', 'resendParentConsent'],
  },
  'src/lib/actions/ambassador-groups.ts': {
    blocked: ['addGroupMembers', 'archiveGroup', 'createGroup', 'markAttendance', 'removeGroupMember', 'setGroupSecondAdult', 'updateGroup'],
  },
  'src/lib/actions/ambassador-onboarding.ts': {
    staff: ['approveInterview', 'getAmbassadorsForOnboardingReview', 'inviteToPowerTeam', 'markWhatsAppTeamCreated'],
  },
  'src/lib/actions/ambassadors.ts': {
    blocked: ['createAmbassador', 'deleteAmbassador', 'updateAmbassador'],
    staff: ['adminUpdateAmbassador', 'updateAmbassadorStatus'],
  },
  'src/lib/actions/associates.ts': {
    allowed: ['changeMyPassword', 'createAssociate', 'deleteAssociate', 'getAssociates', 'getMyAssociateProfile', 'resetAssociatePassword', 'setAssociateStatus', 'updateAssociate', 'updateMyAssociateProfile'],
  },
  'src/lib/actions/broadcasts.ts': {
    staff: ['continueBroadcast', 'createBroadcast', 'previewBroadcastAudience', 'searchBroadcastPeople'],
  },
  'src/lib/actions/business-excellence.ts': {
    allowed: ['deleteOutreachLog', 'getOutreachStats', 'logOutreachActivity', 'setOutreachTarget', 'toggleCRMActivation', 'updateWebsiteContent'],
  },
  'src/lib/actions/business-idea.ts': {
    others: ['getAllBusinessIdeas', 'getBusinessIdeasForReview', 'reviewBusinessIdea', 'saveBusinessIdea', 'submitBusinessIdea'],
  },
  'src/lib/actions/classes.ts': {
    blocked: ['createClass', 'deleteClass', 'markAttendance', 'toggleClassActive', 'updateClass'],
    allowed: ['getAvailableClasses', 'getCoachClasses', 'getMyEnrollments'],
    staff: ['getAllClasses'],
    others: ['withdrawFromClass'],
  },
  'src/lib/actions/coach-events.ts': {
    blocked: ['createCoachEvent', 'deleteCoachEvent', 'updateCoachEvent'],
    allowed: ['getSafeguardingLeadApproval'],
    staff: ['approveSignupPage', 'setSafeguardingLeadApproval', 'stepInAsEventLead', 'withdrawSignupApproval'],
  },
  'src/lib/actions/coach-fee.ts': {
    allowed: ['applyFeeCode', 'coachFeeCheckoutCancelled', 'payCoachFee', 'removeFeeCode'],
  },
  'src/lib/actions/coach-path.ts': {
    staff: ['pauseCoach', 'recordBackgroundCheck', 'recordCallKept', 'recordPracticeNight', 'recordReference', 'setCoachReadyCourse', 'setReadyOverride', 'unpauseCoach'],
  },
  'src/lib/actions/coaches.ts': {
    staff: ['createCoach', 'deleteCoach', 'getCoachDeletionImpact', 'resetCoachPassword', 'updateCoach', 'updateCoachOnboardingStatus', 'updateCoachUserStatus'],
  },
  'src/lib/actions/collaboration.ts': {
    blocked: ['addMeetingLink', 'addReaction', 'attachDocumentToPost', 'createChannel', 'createPost', 'createReply', 'createSharedDocument', 'deletePost', 'getOrCreateDirectMessage', 'joinChannel', 'leaveChannel', 'removeAttachment', 'removeMeetingLink', 'sendDirectMessage', 'togglePinPost', 'updateChannel', 'updatePost', 'updateReply', 'uploadDocument'],
    allowed: ['getChannel', 'getChannelMeetingLinks', 'getChannels', 'getDirectMessageHistory', 'getDirectMessages', 'getMentionableUsers', 'getPostReactions', 'getSharedDocuments', 'getUnreadCounts', 'getUserMentions', 'getUsersForDM', 'markChannelAsRead', 'markMentionAsRead', 'removeReaction'],
    staff: ['deleteChannel', 'deleteSharedDocument', 'getMessageRecordForStaff'],
  },
  'src/lib/actions/courses.ts': {
    staff: ['addQuestion', 'createCourse', 'deleteCourse', 'deleteQuestion', 'getAllCourses', 'getCourseStats', 'toggleCourseActive', 'updateCourse', 'updateQuestion'],
  },
  'src/lib/actions/crm.ts': {
    allowed: ['getCoachDashboard', 'getContact', 'getMyContacts', 'logActivity', 'setContactAssociation', 'setNextFollowUp', 'updateContactNotes', 'updateContactStatus'],
  },
  'src/lib/actions/discount-codes.ts': {
    staff: ['createDiscountCode', 'deleteDiscountCode', 'giveCoachDiscount', 'recordRefund', 'removePaymentDiscount', 'setDiscountCodeActive', 'updateDiscountCode'],
  },
  'src/lib/actions/discovery-admin.ts': {
    blocked: ['blockDiscoveryDate', 'decideAfterCall', 'saveAvailability', 'saveCallRecord', 'saveMyHostSettings', 'setAgeOnCall', 'staffCancelCall', 'unblockDiscoveryDate'],
    allowed: ['previewWaitingEmails'],
    staff: ['changeCallHost', 'hostOptionsForCall', 'moveDiscoveryCall', 'removeDiscoveryHost', 'saveDiscoveryHost', 'slotsForMove'],
  },
  'src/lib/actions/practice-nights.ts': {
    blocked: ['markPracticeResult'],
    allowed: ['cantMakePracticeNight'],
    staff: ['addCoachesToNight', 'cancelPracticeNight', 'createPracticeNight', 'removeCoachFromNight', 'updatePracticeNight'],
  },
  'src/lib/actions/discovery-requests.ts': {
    others: ['requestSlotHelp'],
  },
  'src/lib/actions/email-links.ts': {
    others: ['runEmailLink'],
  },
  'src/lib/actions/event-desk.ts': {
    blocked: ['deskAddAnyway'],
  },
  'src/lib/actions/event-guests-public.ts': {
    others: ['cancelMyPlace', 'confirmAddChildren', 'confirmGuestConsent', 'declineGuestConsent', 'resendMyConsent', 'submitGuestSignup', 'updatePickup'],
  },
  'src/lib/actions/event-plan-budget.ts': {
    blocked: ['addBudgetLine', 'archiveBudgetLine', 'decideSpendRequest', 'requestOverspend', 'setBudgetApprover', 'updateBudgetLine'],
  },
  'src/lib/actions/event-plan-contacts.ts': {
    blocked: ['addContact', 'archiveContact', 'updateContact'],
  },
  'src/lib/actions/event-plan-debrief.ts': {
    blocked: ['addLesson', 'askTeamsForDebrief', 'closeDebrief', 'deleteLesson', 'lessonToDecision', 'lessonToTask', 'remindTeamDebrief', 'reopenDebrief', 'saveDebriefGoals', 'saveDebriefSettings', 'saveTeamDebrief', 'setLessonInTemplate', 'updateLesson'],
  },
  'src/lib/actions/event-plan-files.ts': {
    blocked: ['addPlanFile', 'deletePlanFile', 'getPlanFiles'],
  },
  'src/lib/actions/event-plan-guests.ts': {
    blocked: ['addGuest', 'cancelGuest', 'copyGuestConsentLink', 'eraseGuest', 'exportGuestsCsv', 'importGuestCsv', 'previewGuestCsv', 'resendGuestConsent', 'saveSignupSettings', 'updateGuest'],
  },
  'src/lib/actions/event-plan-run-of-show.ts': {
    blocked: ['addRosItem', 'addWhatIf', 'deleteRosItem', 'deleteWhatIf', 'lockRunOfShow', 'moveRosItem', 'saveRosVersion', 'setFirstAidContact', 'updateRosItem', 'updateWhatIf'],
  },
  'src/lib/actions/event-plan-templates.ts': {
    blocked: ['archiveSavedTemplate', 'renameSavedTemplate', 'restoreSavedTemplate', 'saveAsTemplate'],
  },
  'src/lib/actions/event-plans.ts': {
    allowed: ['getPlanTaskComments'],
    blocked: ['addMilestone', 'addPlanTask', 'addPlanTaskComment', 'addTasksFromTemplate', 'addTeam', 'addTeamMember', 'archivePlan', 'changeEventDate', 'completeMilestone', 'createPlanFromEvent',  'logDecision', 'removeTeamMember', 'restorePlan', 'saveCheckInNotes', 'setMinorDayDetails', 'setPlanTaskStatus', 'setTaskBlocker', 'setTeamStatus', 'updateMilestone', 'updatePlan', 'updatePlanTask', 'updateTeam'],
  },
  'src/lib/actions/events.ts': {
    blocked: ['submitRSVP'],
    allowed: ['checkQualification'],
    staff: ['createEvent', 'deleteEvent', 'updateEvent'],
  },
  'src/lib/actions/feature-config.ts': {
    allowed: ['getEnabledFeaturesForRole', 'isFeatureEnabled'],
    staff: ['getAllFeatureConfigs', 'toggleFeature', 'updateFeatureConfig'],
  },
  'src/lib/actions/follow-up-undo.ts': {
    allowed: ['undoFormFollowUpDone', 'undoShareOutcome'],
  },
  'src/lib/actions/get-involved.ts': {
    blocked: ['addPersonAsInviter'],
    others: ['askToBeContacted', 'bookDiscoveryCall', 'cancelDiscoveryCall', 'declineParentConsent', 'giveParentConsent', 'requestNewLink', 'saveHelpWith', 'signupBookingView', 'submitGetInvolved'],
  },
  'src/lib/actions/impersonation.ts': {
    staff: ['getImpersonationData', 'getUsersForImpersonation'],
  },
  'src/lib/actions/income-goals.ts': {
    allowed: ['createIncomeEntry', 'createWeeklyGoal', 'deleteIncomeEntry', 'deleteWeeklyGoal', 'getIncomeGoalsSummary', 'updateIncomeEntry', 'updateWeeklyGoal'],
  },
  'src/lib/actions/invite-profile.ts': {
    allowed: ['removeInvitePhoto', 'saveInvitePhoto', 'saveInviteProfile'],
  },
  'src/lib/actions/journey-admin.ts': {
    staff: ['addProspectNote', 'assignCoachAndCreateLogin', 'changeProspectRole', 'markProspectNotAFit', 'resendAssessmentQuestions', 'resendCoachJoinLink', 'sendBookingLink'],
  },
  'src/lib/actions/journey-assessment.ts': {
    others: ['markOrientationWatched', 'remindOrientationLater', 'requestJourneyLink', 'submitAssessment'],
  },
  'src/lib/actions/journey-join.ts': {
    others: ['acceptTermsAndJoin', 'applyJoinDiscount', 'createMyLogin', 'journeyCheckoutCancelled', 'markJourneyPaymentReceived', 'removeJoinDiscount', 'sendParentRoleApproval', 'startJourneyCheckout'],
  },
  'src/lib/actions/knowledge-base.ts': {
    allowed: ['getKBArticleBySlug', 'getKBArticles', 'getKBCategories', 'getKBCategoryBySlug'],
    staff: ['archiveKBArticle', 'createKBArticle', 'createKBCategory', 'deleteKBArticle', 'deleteKBCategory', 'publishKBArticle', 'updateKBArticle', 'updateKBCategory'],
  },
  'src/lib/actions/lms/analytics.ts': {
    staff: ['getAllEnrollments', 'getCourseAnalytics', 'getCourseEnrollments', 'getLMSOverviewStats', 'getRecentActivity'],
  },
  'src/lib/actions/lms/content-blocks.ts': {
    staff: ['createContentBlock', 'deleteContentBlock', 'duplicateContentBlock', 'getAvailableSurveys', 'reorderContentBlocks', 'updateContentBlock'],
  },
  'src/lib/actions/lms/courses.ts': {
    staff: ['archiveCourse', 'createCourse', 'deleteCourse', 'getCourse', 'getCourses', 'publishCourse', 'reorderCourses', 'unpublishCourse', 'updateCourse', 'updateCourseDetails'],
  },
  'src/lib/actions/lms/enrollment.ts': {
    allowed: ['enrollInCourse', 'getAvailableCourses', 'getCertificate', 'getCourseForLearner', 'getLessonContent', 'getMyEnrollments', 'markLessonComplete', 'updateContentProgress'],
  },
  'src/lib/actions/lms/exercises.ts': {
    blocked: ['addExerciseComment'],
    allowed: ['deleteExerciseComment', 'getCourseLearners', 'getLearnerCourseWork', 'getMyTeamLearning', 'saveExerciseAnswer'],
  },
  'src/lib/actions/lms/import.ts': {
    staff: ['importCourseFromMarkdown', 'previewCourseImport'],
  },
  'src/lib/actions/lms/lesson-audio.ts': {
    allowed: ['getLessonAudioStatuses', 'saveListenPosition'],
    staff: ['makeLessonAudio'],
  },
  'src/lib/actions/lms/lesson-quiz.ts': {
    allowed: ['answerQuizQuestion', 'getQuizInsights', 'retakeQuiz', 'revealQuizAnswer'],
  },
  'src/lib/actions/lms/lessons.ts': {
    staff: ['createLesson', 'deleteLesson', 'moveLesson', 'reorderLessons', 'updateLesson'],
  },
  'src/lib/actions/lms/modules.ts': {
    staff: ['createModule', 'deleteModule', 'reorderModules', 'updateModule'],
  },
  'src/lib/actions/lms/proof.ts': {
    allowed: ['getMyProof'],
  },
  'src/lib/actions/meeting-check-in.ts': {
    allowed: ['answerCheckIn', 'markCheckInHandled'],
  },
  'src/lib/actions/message-settings.ts': {
    allowed: ['setMessageEmails'],
  },
  'src/lib/actions/messaging.ts': {
    allowed: ['createMessageThread', 'getUnreadCount', 'markMessagesAsRead', 'replyToThread', 'updateThreadStatus'],
  },
  'src/lib/actions/notifications.ts': {
    allowed: ['deleteAllReadNotifications', 'deleteNotification', 'getAllNotifications', 'getNotificationCount', 'getUnreadNotifications', 'markAllNotificationsAsRead', 'markNotificationAsRead'],
  },
  'src/lib/actions/onboarding-config.ts': {
    staff: ['createAmbassadorOnboardingTask', 'createCoachOnboardingTask', 'deleteAmbassadorOnboardingTask', 'deleteCoachOnboardingTask', 'getAmbassadorOnboardingTasks', 'getCoachOnboardingTasks', 'reorderAmbassadorOnboardingTasks', 'reorderCoachOnboardingTasks', 'toggleTaskActive', 'updateAmbassadorOnboardingTask', 'updateCoachOnboardingTask'],
  },
  'src/lib/actions/onboarding.ts': {
    allowed: ['updateCoachProfile', 'uploadProfilePhoto'],
  },
  'src/lib/actions/outreach-admin.ts': {
    staff: ['reshuffleOutreachGroups', 'sendOutreachCheckIn', 'sendOutreachCheckInBulk'],
  },
  'src/lib/actions/outreach-invites.ts': {
    blocked: ['sendInvites'],
  },
  'src/lib/actions/outreach-settings.ts': {
    blocked: ['saveMyProgramPrices'],
    allowed: ['getMyProgramOffer'],
    staff: ['saveProgramOffer', 'saveSiteOutreach'],
  },
  'src/lib/actions/outreach-share.ts': {
    allowed: ['markClosed', 'markFormFollowUpDone', 'markNudged', 'recordShare', 'setShareOutcome'],
  },
  'src/lib/actions/outreach-templates.ts': {
    staff: ['resetOutreachTemplate', 'saveOutreachTemplate'],
  },
  'src/lib/actions/password-reset.ts': {
    others: ['confirmPasswordReset', 'requestPasswordReset', 'validateResetToken'],
  },
  'src/lib/actions/portfolio.ts': {
    blocked: ['replyToPortfolio'],
  },
  'src/lib/actions/program-info.ts': {
    blocked: ['approveVersion', 'putBackOnline'],
    allowed: ['addGroupPage', 'addMyProgram', 'adminPutBackOnline', 'adminTakeOffline', 'answerQuestion', 'answerQuestions', 'askQuestion', 'exportAnswersText', 'getMyPageDetail', 'getMyProgramPages', 'getProgramPagesQueue', 'getTeamPageDetail', 'publishOnBehalf', 'requestAnotherProgram', 'requestChanges', 'saveAnswer', 'saveDraft', 'saveNamesAndGroups', 'sendAnswers', 'sendToCoach', 'takeOffline', 'undoAnswerChanges'],
  },
  'src/lib/actions/program-message-info.ts': {
    blocked: ['saveProgramMessageInfo'],
    allowed: ['getProgramMessageInfo'],
  },
  'src/lib/actions/program-page-images.ts': {
    staff: ['uploadProgramPageImage'],
  },
  'src/lib/actions/program-pages.ts': {
    blocked: ['saveExtraQuestions', 'updateProgram'],
    allowed: ['getMyProgram', 'getMyProgramLeads', 'getMyPrograms', 'setLeadAssociation', 'setLeadFamilyStage', 'submitProgramForReview', 'unpublishProgram'],
    staff: ['adminUnpublishProgram', 'approveProgram', 'assignProgramOwner', 'createCoreQuestion', 'createProgram', 'deleteProgram', 'getAllPrograms', 'getCoreQuestions', 'getProgramQuestionSettings', 'rejectProgram', 'reorderCoreQuestions', 'setCoreQuestionActive', 'setProgramNtVideo', 'setStandardQuestionsEnabled', 'updateCoreQuestion'],
    others: ['confirmProgramSignup', 'getLeadQualificationData', 'getProgramPreview', 'getPublicProgram', 'lookupProgramConfirm', 'markLeadInterested', 'registerInterest', 'submitQualification'],
  },
  'src/lib/actions/program-scripts.ts': {
    blocked: ['resetProgramGuide', 'resetProgramScript', 'saveProgramGuide', 'saveProgramScript'],
    staff: ['resetGeneralScript', 'saveGeneralScript'],
  },
  'src/lib/actions/program-welcome.ts': {
    blocked: ['saveWelcomeNote'],
    allowed: ['draftWelcomeNote', 'getWelcomePanel', 'stopWelcomeNote'],
  },
  'src/lib/actions/prospects.ts': {
    others: ['acceptTerms', 'cancelInterviewBooking', 'checkPriorBookingAvailability', 'completeInterview', 'completeOrientation', 'createCoachFromProspect', 'createManualProspect', 'createProspect', 'deleteProspect', 'generateAcceptanceToken', 'generateBizDevInterviewToken', 'generateBusinessFormToken', 'generateOrientationToken', 'getAllProspects', 'getProspect', 'getProspectAssessmentResults', 'getProspectByBizDevInterviewToken', 'getProspectByOrientationToken', 'getProspectByToken', 'getProspectStats', 'loadBusinessFormDraft', 'revertInterviewDecision', 'saveBusinessFormDraft', 'scheduleInterview', 'scheduleOrientation', 'submitBusinessForm', 'updateProspectStatus'],
  },
  'src/lib/actions/push.ts': {
    allowed: ['getPushConfig', 'removePushSubscription', 'savePushSubscription', 'sendTestPush'],
  },
  'src/lib/actions/resource-center.ts': {
    blocked: ['addClass', 'deleteClass', 'updateClassAttendance'],
    allowed: ['checkEligibility', 'submitApplication'],
    staff: ['reviewApplication'],
  },
  'src/lib/actions/role-approval.ts': {
    blocked: ['hostSendRoleApproval'],
    allowed: ['hostRoleApprovalStatus'],
    others: ['parentApproveRole', 'parentDeclineRole'],
  },
  'src/lib/actions/role-settings.ts': {
    staff: ['saveRoleSettings'],
  },
  'src/lib/actions/running-costs.ts': {
    staff: ['createCostItem', 'deleteCostItem', 'updateCostItem'],
  },
  'src/lib/actions/site-pages.ts': {
    allowed: ['getSitePage', 'getSitePages', 'updateSitePage'],
  },
  'src/lib/actions/interests.ts': {
    staff: ['discardInterestDraft', 'makeInterestDraft', 'publishInterestDraft', 'restartInterestDraft', 'reuseInterestVersion', 'saveInterestDraft', 'saveInterestTeamEmail', 'setInterestOpen'],
  },
  'src/lib/actions/safety-page.ts': {
    staff: ['publishSafetyPage', 'saveSafetyPage', 'unpublishSafetyPage'],
  },
  'src/lib/actions/sponsored-seat.ts': {
    blocked: ['offerSponsoredSeat', 'resendPartnerCode'],
    allowed: ['undoSponsoredSeatOffer'],
  },
  'src/lib/actions/sponsorship.ts': {
    others: ['addAdminNotes', 'createSponsorshipRequest', 'deleteSponsorshipRequest', 'updateSponsorshipStatus'],
  },
  'src/lib/actions/support.ts': {
    allowed: ['assignSupportMessage', 'replyAsSender', 'replyAsTeam', 'sendSupportMessage', 'setSupportStatus'],
  },
  'src/lib/actions/surveys.ts': {
    allowed: ['getSurveysForRole', 'submitSurvey'],
    staff: ['addQuestion', 'addQuestionToPage', 'createSurvey', 'createSurveyPage', 'deleteQuestion', 'deleteSurvey', 'deleteSurveyPage', 'duplicateQuestion', 'exportSurveyResultsCSV', 'getAllSurveys', 'getCoachAssessmentLink', 'getIndividualResponses', 'getOrCreateCoachAssessment', 'getSurveyById', 'getSurveyResults', 'moveQuestionToPage', 'reorderQuestions', 'reorderSurveyPages', 'updateQuestion', 'updateSurvey', 'updateSurveyPage', 'updateSurveyStatus'],
    others: ['getPublicSurvey', 'getPublicSurveyList', 'submitPublicSurvey'],
  },
  'src/lib/actions/tasks.ts': {
    blocked: ['addTaskComment', 'archiveTask', 'assignTask', 'reassignTask', 'saveTaskNotes', 'setTaskStatus', 'setTaskWaiting', 'updateTaskDetails'],
    allowed: ['createMyTask', 'getAssignee', 'getMyTasks', 'getOlderDoneTasks', 'getTaskDetail', 'getTaskView', 'searchAssignees'],
  },
  'src/lib/actions/time.ts': {
    allowed: ['createMyProject', 'deleteEntry', 'getMyTime', 'saveEntry', 'startTimer', 'stopTimer'],
  },
  'src/lib/actions/users.ts': {
    staff: ['createUser', 'deleteUser', 'getAllUsers', 'getUserFeaturePermissions', 'removeUserFeaturePermission', 'resetUserPassword', 'setUserFeaturePermission', 'setUserFeaturePermissions', 'setUserRoles', 'updateUserRole'],
  },
}
