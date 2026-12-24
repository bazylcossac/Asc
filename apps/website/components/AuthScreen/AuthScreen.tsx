import type { ReactNode } from "react";
import Wordmark from "@/components/Wordmark";
import Scenery from "./Scenery";
import "../../../desktop/ui/themes.css";
import "../../../desktop/ui/scenery.css";
import styles from "./auth.module.css";

/** The website half of signing in. It continues the sign-in screen of Asc Desktop. */
export default function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <main className={styles.screen} data-theme="meadow">
      <div className={styles.side}>
        <Wordmark width={78} />
        <div className={styles.content}>{children}</div>
      </div>
      <Scenery className={styles.scene} />
    </main>
  );
}
