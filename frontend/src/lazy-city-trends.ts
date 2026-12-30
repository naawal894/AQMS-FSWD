import { lazy } from "react";

export const CityHistory = lazy(() => import("./citizen-trends").then(module => ({default: module.CityHistory})));
export const CityForecast = lazy(() => import("./citizen-trends").then(module => ({default: module.CityForecast})));
export const CityComparison = lazy(() => import("./citizen-trends").then(module => ({default: module.CityComparison})));
