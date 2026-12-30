import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TorrentLoading, type TorrentLoadingProps } from "../src/torrent-loading";
import { splitTorrentTitle } from "../src/torrent-format";

const props: TorrentLoadingProps = {
  title: "Big Buck Bunny",
  stage: "connecting",
  numPeers: 0,
  downloadSpeed: 0,
  onCancel: () => {},
};
const problem = { title: "Nobody is sharing this video", description: "We are still looking." };

describe("TorrentLoading", () => {
  it("shows the title with each stage in plain words", () => {
    const { rerender } = render(<TorrentLoading {...props} />);
    expect(screen.getByRole("group", { name: "Loading Big Buck Bunny" })).toBeInTheDocument();
    expect(screen.getByText("Big Buck Bunny")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^Finding people who share this video$/);
    rerender(<TorrentLoading {...props} stage="metadata" />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Getting the file list$/);
    rerender(<TorrentLoading {...props} stage="buffering" />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Buffering the start of the video$/);
  });

  it("renders without a title", () => {
    render(<TorrentLoading {...props} title="" />);
    expect(screen.getByRole("group", { name: "Loading video" })).toBeInTheDocument();
  });

  it.each(["connecting", "metadata", "buffering"] as const)("has a progressbar without a value while %s", (stage) => {
    render(<TorrentLoading {...props} stage={stage} />);
    expect(screen.getByRole("progressbar", { name: "Loading" })).not.toHaveAttribute("aria-valuenow");
  });

  it("keeps the changing numbers out of the live region", () => {
    render(<TorrentLoading {...props} stage="buffering" numPeers={14} downloadSpeed={3565158} />);
    expect(screen.getByText("14 peers")).toBeInTheDocument();
    expect(screen.getByText("3.4 MB/s")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).not.toHaveTextContent(/\d/);
  });

  it("writes one peer in the singular", () => {
    render(<TorrentLoading {...props} numPeers={1} />);
    expect(screen.getByText("1 peer")).toBeInTheDocument();
  });

  it("shows a problem in place of the stage while it keeps looking, and returns to the stage", () => {
    const { rerender } = render(<TorrentLoading {...props} />);
    const status = screen.getByRole("status");
    rerender(<TorrentLoading {...props} problem={problem} />);
    // The same live region, so that the change is announced.
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent(problem.title);
    expect(screen.getByText(problem.description)).toBeInTheDocument();
    expect(screen.queryByText("Finding people who share this video")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(screen.getByText("0 peers")).toBeInTheDocument();
    rerender(<TorrentLoading {...props} numPeers={2} />);
    expect(status).toHaveTextContent("Finding people who share this video");
    expect(screen.queryByText(problem.title)).not.toBeInTheDocument();
  });

  it("shows only the message and Close once it has failed", async () => {
    const onCancel = jest.fn();
    render(<TorrentLoading {...props} problem={problem} failed onCancel={onCancel} />);
    expect(screen.getByRole("status")).toHaveTextContent(problem.title);
    expect(screen.getByText(problem.description)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText(/peers|KB\/s/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, problem])("cancels, with or without a problem", async (current) => {
    const onCancel = jest.fn();
    render(<TorrentLoading {...props} problem={current} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("sets the details of a release name apart and keeps the full name at hand", () => {
    const name = "Big.Buck.Bunny.2008.1080p.BluRay.x264-GROUP.mkv";
    render(<TorrentLoading {...props} title={name} />);
    expect(screen.getByText("Big Buck Bunny")).toHaveAttribute("title", name);
    expect(screen.getByText("2008 · 1080p · BluRay · x264-GROUP")).toBeInTheDocument();
  });
});

describe("splitTorrentTitle", () => {
  it.each([
    ["Holiday 2014", "Holiday 2014", null],
    ["2001 A Space Odyssey (1968) [1080p]", "2001 A Space Odyssey", "1968 · 1080p"],
    ["Blade.Runner.2049.2017.2160p.WEB-DL", "Blade Runner 2049", "2017 · 2160p · WEB-DL"],
    ["Some.Show.S01E02.The.Web.720p.HDTV", "Some Show S01E02 The Web", "720p · HDTV"],
    ["Dr. Strangelove", "Dr. Strangelove", null],
    ["1984 1080p", "1984", "1080p"],
    ["1080p.BluRay.mkv", "1080p", "BluRay"],
    ["Sintel.mp4", "Sintel", null],
    ["", "", null],
  ])("splits %s", (name, title, details) => {
    expect(splitTorrentTitle(name)).toEqual({ title, details });
  });
});
