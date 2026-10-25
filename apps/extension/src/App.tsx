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
import { FormProvider } from "./components/Form/providers/FormProvider";
import AttachCurrentWebsite from "./components/Form/components/AttachCurrentWebsite";
import QueryProvider from "./globals/QueryProvider";

function AppContent() {
  const { isPopupVisible, isOverlayVisible, selectedArea } = useAppContext();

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
          </FormWrapper>
        </>
      )}
    </>
  );
}

function App() {
  return (
    <QueryProvider>
      <AppProvider>
        <AttachmentsProvider>
          <FormProvider>
            <AppContent />
          </FormProvider>
        </AttachmentsProvider>
      </AppProvider>
    </QueryProvider>
  );
}

export default App;
