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

  it("shows Cancel only when cancelling is possible", () => {
    const { rerender } = render(<VideoOverlay isLoading loadingMessage="Remuxing" />);
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    rerender(<VideoOverlay isLoading loadingMessage="Remuxing" onCancel={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});
