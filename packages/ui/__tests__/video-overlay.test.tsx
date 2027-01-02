import React from "react";
import { render, screen } from "@testing-library/react";
import { VideoOverlay } from "../src/video-overlay";

describe("VideoOverlay", () => {
  it("renders nothing when idle", () => {
    const { container } = render(<VideoOverlay isLoading={false} loadingMessage="" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("announces the loading message as a status", () => {
    render(<VideoOverlay isLoading loadingMessage="Switching audio track..." />);
    expect(screen.getByRole("status")).toHaveTextContent("Switching audio track...");
  });

  it("falls back to a default message", () => {
    render(<VideoOverlay isLoading loadingMessage="" />);
    expect(screen.getByRole("status")).toHaveTextContent("Processing video...");
  });

  it("exposes processing progress as a progressbar", () => {
    render(<VideoOverlay isLoading loadingMessage="Remuxing" processingProgress={0.42} throughputMBs={12} eta={30} />);
    const bar = screen.getByRole("progressbar", { name: "Processing progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
  });

  it("keeps the fast-changing speed and time left out of the live region", () => {
    render(<VideoOverlay isLoading loadingMessage="Remuxing" processingProgress={0.42} throughputMBs={12} eta={30} />);
    expect(screen.getByText(/12 MB\/s/)).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent("MB/s");
  });

  it("has no progressbar while nothing is known, and keeps its place if a value may come", () => {
    const { container, rerender } = render(<VideoOverlay isLoading loadingMessage="Loading" />);
    expect(container.querySelector(".min-h-11")).toBeNull();
    for (const unknown of [null, 0, 1]) {
      rerender(<VideoOverlay isLoading loadingMessage="Loading" processingProgress={unknown} />);
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    }
    rerender(<VideoOverlay isLoading loadingMessage="Loading" processingProgress={null} />);
    const place = container.querySelector(".min-h-11");
    rerender(<VideoOverlay isLoading loadingMessage="Loading" processingProgress={0.1} />);
    expect(place).toContainElement(screen.getByRole("progressbar"));
  });

  it("leaves the announcement to the player when asked to", () => {
    render(<VideoOverlay isLoading loadingMessage="Loading" announced={false} />);
    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows Cancel only when cancelling is possible", () => {
    const { rerender } = render(<VideoOverlay isLoading loadingMessage="Remuxing" />);
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    rerender(<VideoOverlay isLoading loadingMessage="Remuxing" onCancel={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});
