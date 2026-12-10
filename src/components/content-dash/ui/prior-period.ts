import { createContext } from "react";

/** False for ranges with no earlier period to compare against ("All time"): no change pills, no "vs prior". */
export const HasPriorPeriod = createContext(true);
