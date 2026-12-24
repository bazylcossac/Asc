import Card from "./components/Card";
import { Symbols } from "./components/Icon";
import { AppProvider, useAppContext } from "./components/Providers/AppProvider";
import { ChatProvider } from "./components/Providers/ChatProvider";
import Selection from "./components/Selection";
import Settings from "./components/Settings";

function Windows() {
  const { theme, screenshot, isSettingsOpen, isOpen, region } = useAppContext();
  return (
    <div className="asc-root overlay" data-theme={theme}>
      <Symbols />
      <ChatProvider>
        {isOpen && region && <Card region={region} />}
        {isSettingsOpen && <Settings />}
      </ChatProvider>
      {screenshot && <Selection />}
    </div>
  );
}

const App = () => (
  <AppProvider>
    <Windows />
  </AppProvider>
);

export default App;
