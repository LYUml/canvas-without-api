export const demo = {
  async list(route) {
    if (route.startsWith("courses?"))
      return [{ id: 42, course_code: "DEMO1000", name: "Sample course" }];
    if (route.endsWith("/files"))
      return [
        { id: 5, display_name: "Assignment brief.txt", updated_at: "v1" },
      ];
    if (route.includes("/modules"))
      return [
        {
          id: 1,
          name: "Week 1",
          items_count: 1,
          items: [{ id: 3, type: "File", content_id: 5, title: "Brief" }],
        },
      ];
    if (route.includes("assignments"))
      return [
        {
          id: 1,
          name: "Design report",
          due_at: "2027-02-01T15:59:00Z",
          submission: { workflow_state: "unsubmitted" },
        },
      ];
    if (route.includes("quizzes"))
      return [
        {
          id: 2,
          title: "Quiz 1",
          unlock_at: "2027-02-02T02:00:00Z",
          due_at: "2027-02-02T02:30:00Z",
          time_limit: 30,
        },
      ];
    if (route.includes("calendar_events"))
      return [
        {
          id: 3,
          title: "Lab",
          start_at: "2027-02-03T04:00:00Z",
          end_at: "2027-02-03T05:00:00Z",
          location_name: "Room A",
        },
      ];
    if (route.includes("discussion_topics"))
      return [
        {
          id: 4,
          title: "Schedule change",
          message:
            "<p>No tutorial next Monday.</p><p>Deadline extended to 5 February.</p>",
          posted_at: "2027-01-29T04:00:00Z",
        },
      ];
    throw Error("Unknown demo route");
  },
  async download() {
    return Buffer.from("Sample coursework only");
  },
};
