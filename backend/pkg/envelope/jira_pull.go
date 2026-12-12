package envelope

// JiraPullFieldPrefix marks a canonical PR URL reported by Jira. Its value identifies the field or panel.
const JiraPullFieldPrefix = "jira.pull/"

// JiraDevelopmentSource identifies a PR read from the built-in Jira Development panel.
const JiraDevelopmentSource = "development"

// JiraDevelopmentReadState is set to "unavailable" when the panel could not be fully read.
const JiraDevelopmentReadState = "jira.development/read_state"
