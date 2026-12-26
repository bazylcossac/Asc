import Card from "./components/Card";
import { Symbols } from "./components/Icon";
import { AccountProvider } from "./components/Providers/AccountProvider";
import { AppProvider, useAppContext } from "./components/Providers/AppProvider";
import { ChatProvider } from "./components/Providers/ChatProvider";
import Selection from "./components/Selection";
import Settings from "./components/Settings";

function Windows() {
  const { theme, screenshot, isSettingsOpen, cards } = useAppContext();
  return (
    <div className="asc-root overlay" data-theme={theme}>
      <Symbols />
      <AccountProvider>
        {cards.map((chat) => (
          <ChatProvider key={chat.id} chat={chat}>
            <Card chat={chat} />
          </ChatProvider>
        ))}
        {isSettingsOpen && <Settings />}
      </AccountProvider>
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
