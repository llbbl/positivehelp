import { fireEvent, render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import MessageDisplay from "@/app/msg/[slug]/message-display";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function display(prevSlug: string | null, nextSlug: string | null) {
	return render(
		<MessageDisplay
			bgColor=""
			message={{
				id: 10,
				text: "Hello",
				url: "hello",
				date: "2026-12-01",
				authors: [],
				navigation: { prevSlug, nextSlug },
			}}
		/>,
	);
}

beforeEach(() => push.mockClear());

it("navigates backward and forward for lowercase and uppercase shortcuts", () => {
	display("previous", "next");
	for (const key of ["b", "n", "B", "N"]) {
		fireEvent.keyDown(window, { key, shiftKey: key === key.toUpperCase() });
	}
	expect(push.mock.calls).toEqual([
		["/msg/previous"],
		["/msg/next"],
		["/msg/previous"],
		["/msg/next"],
	]);
});

it("leaves modified shortcuts and keys in editable or form fields alone", () => {
	const { container } = display("previous", "next");
	for (const key of ["b", "n"]) {
		for (const modifier of ["metaKey", "ctrlKey", "altKey"]) {
			fireEvent.keyDown(window, { key, [modifier]: true });
		}
		for (const tag of ["input", "textarea", "select", "div"]) {
			const target = document.createElement(tag);
			if (tag === "div") {
				target.contentEditable = "true";
				// JSDOM does not compute the browser's isContentEditable flag.
				Object.defineProperty(target, "isContentEditable", { value: true });
			}
			container.append(target);
			fireEvent.keyDown(target, { key });
		}
	}
	expect(push).not.toHaveBeenCalled();
});

it("ignores a shortcut when its neighbor is missing", () => {
	const first = display(null, "next");
	fireEvent.keyDown(window, { key: "b" });
	first.unmount();
	display("previous", null);
	fireEvent.keyDown(window, { key: "n" });
	expect(push).not.toHaveBeenCalled();
});
