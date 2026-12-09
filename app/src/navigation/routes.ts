export type PrimaryTab = "home" | "events" | "feed" | "board" | "profile";
export type BoardSection = "attendance" | "summary" | "roles" | "instruments" | "push" | "feedback";
export type AttendanceFocusStatus = "going" | "not_going";

export type AppRoute =
  | { name: "home" }
  | { name: "events" }
  | { name: "calendar" }
  | { name: "eventDetail"; eventId: string }
  | { name: "attendance"; eventId: string; focusStatus?: AttendanceFocusStatus }
  | { name: "setlist"; eventId: string }
  | { name: "squad"; eventId: string }
  | { name: "attendanceWorkspace" }
  | { name: "attendanceManager" }
  | { name: "attendanceSummary" }
  | { name: "roleManagement" }
  | { name: "pushOverview" }
  | { name: "instrumentMapping" }
  | { name: "orchestraAttendance" }
  | { name: "feed" }
  | { name: "feedPost"; postId: string }
  | { name: "feedCompose" }
  | { name: "feedback" }
  | { name: "news" }
  | { name: "feedbackInbox" }
  | { name: "profile" };

export function routeToTab(route: AppRoute): PrimaryTab {
  if (route.name === "home") {
    return "home";
  }

  if (route.name === "profile" || route.name === "orchestraAttendance" || route.name === "feedback" || route.name === "news") {
    return "profile";
  }

  if (route.name === "calendar") {
    return "events";
  }

  if (route.name === "feed" ||
    route.name === "feedPost" ||
    route.name === "feedCompose") {
    return "feed";
  }

  if (
    route.name === "attendanceWorkspace" ||
    route.name === "attendanceManager" ||
    route.name === "attendanceSummary" ||
    route.name === "roleManagement" ||
    route.name === "pushOverview" ||
    route.name === "feedbackInbox" ||
    route.name === "instrumentMapping"
  ) {
    return "board";
  }

  return "events";
}

export function routeToBoardSection(route: AppRoute): BoardSection | null {
  if (route.name === "attendanceWorkspace" || route.name === "attendanceManager") {
    return "attendance";
  }
  if (route.name === "attendanceSummary") {
    return "summary";
  }
  if (route.name === "roleManagement") {
    return "roles";
  }
  if (route.name === "instrumentMapping") {
    return "instruments";
  }
  if (route.name === "pushOverview") {
    return "push";
  }
  if (route.name === "feedbackInbox") {
    return "feedback";
  }
  return null;
}
