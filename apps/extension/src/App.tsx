import Settings from "./components/Settings";
import Overlay from "./components/Overlay";
import QuestionInput from "./components/Form/components/QuestionInput";
import AscButton from "./components/Form/components/AscButton";
import FormWrapper from "./components/Form/providers/FormWrapper";
import ProvidersSelect from "./components/Models/components/ProvidersSelect";
import SelectedAreaComponent from "./components/SelectedArea";
import Conversation from "./components/Conversation";
import AddAtachmentButton from "./components/Form/Attachments/components/AddAtachmentButton";
import AttachmentsProvider from "./components/Providers/AttachmentsProvider";
import AttachmentsArea from "./components/Form/Attachments/components/AtttachmentsArea";
import { AppProvider, useAppContext } from "./components/Providers/AppProvider";
import {
  FormProvider,
  useFormContext,
} from "./components/Form/providers/FormProvider";
import AttachCurrentWebsite from "./components/Form/components/AttachCurrentWebsite";
import QueryProvider from "./globals/QueryProvider";

function AppContent() {
  const { isPopupVisible, isOverlayVisible, selectedArea } = useAppContext();
  const { connectionState, openSignIn, preferences } = useFormContext();

  return (
    <>
      {isOverlayVisible && !selectedArea && <Overlay />}

      {isOverlayVisible && selectedArea && (
        <div className="fixed bg-black/50 h-screen w-screen top-0 left-0 z-[9999]" />
      )}

      {isPopupVisible && <Settings />}

      {selectedArea && (
        <>
          <SelectedAreaComponent />

          <Conversation />

          <FormWrapper>
            {preferences.provider === "asc" &&
            connectionState !== "signed_in" ? (
              <div className="space-y-3 p-3 text-white">
                <p role="status">
                  {connectionState === "checking"
                    ? "Checking sign-in…"
                    : connectionState === "signed_out"
                      ? "Sign in to Asc to ask a question."
                      : "Could not verify your sign-in. Open your account to retry."}
                </p>
                {connectionState !== "checking" && (
                  <button
                    className="rounded-lg bg-blue-600 px-4 py-2"
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted)
                        void openSignIn().catch(() => undefined);
                    }}
                  >
                    Sign in on Asc
                  </button>
                )}
                {preferences.desktop && <ProvidersSelect />}
              </div>
            ) : (
              <div className="flex flex-col gap-2 w-full">
                <AttachmentsArea />
                <div className="flex items-center gap-0 w-full">
                  <AddAtachmentButton />
                  <ProvidersSelect />
                  <QuestionInput />
                  <AttachCurrentWebsite />
                  <AscButton />
                </div>
              </div>
            )}
          </FormWrapper>
        </>
      )}
    </>
  );
}

function Conversations() {
  const { conversationKey } = useAppContext();
  return (
    <FormProvider key={conversationKey}>
      <AppContent />
    </FormProvider>
  );
}

function App() {
  return (
    <QueryProvider>
      <AppProvider>
        <AttachmentsProvider>
          <Conversations />
        </AttachmentsProvider>
      </AppProvider>
    </QueryProvider>
  );
}

export default App;
