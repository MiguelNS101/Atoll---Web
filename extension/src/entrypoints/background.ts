export default defineBackground(() => {
  const configureSidePanel = async (): Promise<void> => {
    try {
      const sidePanelApi = (
        browser as unknown as {
          sidePanel?: {
            setPanelBehavior?: (options: { openPanelOnActionClick: boolean }) => Promise<void>;
          };
        }
      ).sidePanel;

      if (sidePanelApi?.setPanelBehavior) {
        await sidePanelApi.setPanelBehavior({ openPanelOnActionClick: true });
      }
    } catch {
      // Ignore on browsers without sidePanel API (e.g. Firefox uses sidebar_action)
    }
  };

  void configureSidePanel();

  browser.runtime.onInstalled.addListener(() => {
    void configureSidePanel();
  });

  if (browser.runtime.onStartup) {
    browser.runtime.onStartup.addListener(() => {
      void configureSidePanel();
    });
  }
});
