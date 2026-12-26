export function response(turn: number, toolName?: string, input?: object) {
  const events = [
    { type: 'start', messageId: 'm' + turn },
    { type: 'start-step' },
    ...(toolName
      ? [{ type: 'tool-input-available', toolCallId: 'c' + turn, toolName, input }]
      : [
          { type: 'text-start', id: 'end' },
          { type: 'text-delta', id: 'end', delta: 'Script complete' },
          { type: 'text-end', id: 'end' },
        ]),
    { type: 'finish-step' },
    { type: 'finish', finishReason: toolName ? 'tool-calls' : 'stop' },
  ]
  return events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n'
}
