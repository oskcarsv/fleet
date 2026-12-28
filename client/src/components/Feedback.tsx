import { useEffect, useState } from "react";
import { DIALOG_EVENT, TOAST_EVENT, type Question } from "../lib/feedback";
import { Modal } from "./Modal";

/** Draws what ask() and toast() request. Mounted once. */
export function Feedback() {
  const [question, setQuestion] = useState<Question>(),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let timer: number;
    function show(e: Event) {
      setNotice((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(""), 3200);
    }
    function dialog(e: Event) {
      setQuestion((previous) => {
        previous?.finish(null); // Only one question fits on screen.
        return (e as CustomEvent<Question>).detail;
      });
    }
    addEventListener(DIALOG_EVENT, dialog);
    addEventListener(TOAST_EVENT, show);
    return () => {
      clearTimeout(timer);
      removeEventListener(DIALOG_EVENT, dialog);
      removeEventListener(TOAST_EVENT, show);
    };
  }, []);
  function done(value: string | null) {
    question?.finish(value);
    setQuestion(undefined);
  }
  return (
    <>
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
      {question && (
        <Modal title={question.title} close={() => done(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              done(e.currentTarget.querySelector("textarea")?.value ?? "ok");
            }}
          >
            {question.initial !== undefined && (
              <textarea
                data-autofocus
                aria-label={question.title}
                defaultValue={question.initial}
                onFocus={(e) => e.target.select()}
              />
            )}
            <button type="button" onClick={() => done(null)}>
              Cancel
            </button>
            <button className="primary">{question.action}</button>
          </form>
        </Modal>
      )}
    </>
  );
}
