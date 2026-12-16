import { create } from "zustand";
import { getTodayProductDate } from "@/utils/dateUtils.js";

/**
 * Planner Store
 * 
 * Centralized client-side state for the Planner interface.
 */
export const usePlannerStore = create((set) => ({
  activeTab: "today", // 'today' | 'timeline' | 'tasks' | 'routines' | 'goals' | 'notes'
  selectedDate: getTodayProductDate(),
  viewMode: "day", // 'day' | 'week' | 'month'
  selectedTaskId: null,
  selectedGoalId: null,
  selectedNoteId: null,
  taskFilter: "active", // 'all' | 'active' | 'completed' | 'today'
  searchQuery: "",

  // Per-tab UI filter & search state (preserved across tab switches)
  todaySearch: "",
  timelineMobileView: "timeline",
  timelineQueueType: "tasks",
  timelineQueueFilter: "all",
  timelineRoutineFilter: "all",
  timelineQueueSearch: "",
  tasksGoalFilter: "all",
  tasksPriorityFilter: "all",
  tasksSortBy: "default",
  tasksSearch: "",
  goalsFilter: "all",
  goalsSearch: "",
  routinesFilter: "active",
  routinesSearch: "",
  notesSearch: "",
  notesFilterMode: "all",
  tabScrollPositions: {},

  setActiveTab: (activeTab) => set({ activeTab }),
  setSelectedDate: (date) => set({ selectedDate: date }),
  setViewMode: (viewMode) => set({ viewMode }),
  setSelectedTaskId: (selectedTaskId) => set({ selectedTaskId }),
  setSelectedGoalId: (selectedGoalId) => set({ selectedGoalId }),
  setSelectedNoteId: (selectedNoteId) => set({ selectedNoteId }),
  setTaskFilter: (taskFilter) => set({ taskFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  setTodaySearch: (todaySearch) => set({ todaySearch }),
  setTimelineMobileView: (timelineMobileView) => set({ timelineMobileView }),
  setTimelineQueueType: (timelineQueueType) => set({ timelineQueueType }),
  setTimelineQueueFilter: (timelineQueueFilter) => set({ timelineQueueFilter }),
  setTimelineRoutineFilter: (timelineRoutineFilter) => set({ timelineRoutineFilter }),
  setTimelineQueueSearch: (timelineQueueSearch) => set({ timelineQueueSearch }),
  setTasksGoalFilter: (tasksGoalFilter) => set({ tasksGoalFilter }),
  setTasksPriorityFilter: (tasksPriorityFilter) => set({ tasksPriorityFilter }),
  setTasksSortBy: (tasksSortBy) => set({ tasksSortBy }),
  setTasksSearch: (tasksSearch) => set({ tasksSearch }),
  setGoalsFilter: (goalsFilter) => set({ goalsFilter }),
  setGoalsSearch: (goalsSearch) => set({ goalsSearch }),
  setRoutinesFilter: (routinesFilter) => set({ routinesFilter }),
  setRoutinesSearch: (routinesSearch) => set({ routinesSearch }),
  setNotesSearch: (notesSearch) => set({ notesSearch }),
  setNotesFilterMode: (notesFilterMode) => set({ notesFilterMode }),
  setTabScrollPosition: (tab, scrollTop) =>
    set((state) => {
      const nextVal = Math.max(0, Number(scrollTop) || 0);
      if (state.tabScrollPositions[tab] === nextVal) return state;
      return {
        tabScrollPositions: {
          ...state.tabScrollPositions,
          [tab]: nextVal,
        },
      };
    }),

  reset: () =>
    set({
      activeTab: "today",
      selectedDate: getTodayProductDate(),
      viewMode: "day",
      selectedTaskId: null,
      selectedGoalId: null,
      selectedNoteId: null,
      taskFilter: "active",
      searchQuery: "",
      todaySearch: "",
      timelineMobileView: "timeline",
      timelineQueueType: "tasks",
      timelineQueueFilter: "all",
      timelineRoutineFilter: "all",
      timelineQueueSearch: "",
      tasksGoalFilter: "all",
      tasksPriorityFilter: "all",
      tasksSortBy: "default",
      tasksSearch: "",
      goalsFilter: "all",
      goalsSearch: "",
      routinesFilter: "active",
      routinesSearch: "",
      notesSearch: "",
      notesFilterMode: "all",
      tabScrollPositions: {},
    }),
}));
