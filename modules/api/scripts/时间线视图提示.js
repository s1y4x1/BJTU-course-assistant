// @bjtu {"schedule":{"type":"once"}}
(async () => {
  const title = '#course-view-toggle';
  if (await dom.query(title + '[aria-pressed="false"]')) {
    await dom.call(title, 'classList.add', 'timeline-hint');
  }
})()
