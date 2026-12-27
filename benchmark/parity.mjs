const condition = { domain: 'Condition', conceptId: 201826, conceptName: 'Diabetes' }
const entry = { name: 'set_entry_event', args: condition }
const window = { name: 'set_observation_window', args: { priorDays: 365, postDays: 30 } }
const rule = { name: 'add_inclusion_rule', args: { name: 'prior dx', logicType: 'ALL', events: [condition] } }
export const scenarios = {
  entry: [entry],
  correction: [entry, window, { name: window.name, args: { priorDays: 90, postDays: 0 } }],
  inclusion: [entry, window, rule],
}
