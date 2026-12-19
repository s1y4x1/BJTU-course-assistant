(function () {
  'use strict';
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type !== 'PHYVLAB_BACKGROUND_REFRESH') return false;
    BjtuPhyvlabPlatform.fetchBackgroundCourses(message.settings || {}).then(
      (courses) => respond({ ok: true, courses }),
      (error) => respond({ ok: false, error: error.message, code: error.code || '' })
    );
    return true;
  });
})();
