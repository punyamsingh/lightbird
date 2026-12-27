import React from "react";

// React 18 forwards inert as a string attribute. React 19 treats it as a boolean.
const inert = Number.parseInt(React.version, 10) >= 19 ? true : "";

/** Props that take an element and everything inside it out of the tab order and the accessibility tree. */
export const inertProps = (isInert: boolean) => (isInert ? { inert } : {});
