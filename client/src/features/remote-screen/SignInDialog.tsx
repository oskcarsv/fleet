import { Modal } from "../../components/Modal";

interface Props {
  /** Names of the values that the Mac asks for. */
  fields: string[];
  submit: (credentials: Record<string, string>) => void;
  close: () => void;
}

export function SignInDialog({ fields, submit, close }: Props) {
  return (
    <Modal title="Sign in to Screen Sharing" close={close}>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          submit(Object.fromEntries(new FormData(form)) as Record<string, string>);
          form.reset();
        }}
      >
        {fields.map((field) => (
          <label key={field}>
            {field[0].toUpperCase() + field.slice(1)}
            <input
              required
              name={field}
              // Browsers ignore "off" for passwords and would fill in a saved one.
              autoComplete={field === "password" ? "new-password" : "off"}
              autoCapitalize="off"
              type={field === "password" ? "password" : "text"}
            />
          </label>
        ))}
        <button className="primary">Sign in</button>
      </form>
    </Modal>
  );
}
