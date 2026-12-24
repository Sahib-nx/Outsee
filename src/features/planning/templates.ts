import type { ChecklistCategory, OutingActivityType } from "@/types/database";

export interface ChecklistTemplateItem {
  label: string;
  category: ChecklistCategory;
}

export interface ChecklistTemplate {
  title: string;
  description: string;
  items: ChecklistTemplateItem[];
}

export const CHECKLIST_CATEGORIES: { value: ChecklistCategory; label: string }[] = [
  { value: "essentials", label: "Essentials" },
  { value: "clothing", label: "Clothing" },
  { value: "safety", label: "Safety" },
  { value: "food", label: "Food" },
  { value: "documents", label: "Documents" },
  { value: "misc", label: "Misc" },
];

export const CHECKLIST_TEMPLATES: Record<OutingActivityType, ChecklistTemplate> = {
  trekking: {
    title: "Trekking Essentials",
    description: "Suggested gear, safety, and documents for trail days.",
    items: [
      { label: "Trekking shoes (broken in)", category: "clothing" },
      { label: "2L water bottle or hydration bladder", category: "essentials" },
      { label: "First-aid kit & blister plasters", category: "safety" },
      { label: "Headlamp or torch with spare batteries", category: "safety" },
      { label: "Rain poncho / windcheater", category: "clothing" },
      { label: "Electrolytes & trail snacks", category: "food" },
      { label: "Government ID & trail permits", category: "documents" },
      { label: "Power bank & charging cable", category: "essentials" },
      { label: "Trash bag (leave no trace)", category: "misc" },
    ],
  },
  camping: {
    title: "Camping Prep",
    description: "Core overnight checklist for tents, warmth, and camp safety.",
    items: [
      { label: "Tent, poles & rainfly", category: "essentials" },
      { label: "Sleeping bag & sleeping mat", category: "essentials" },
      { label: "Thermal layer & warm socks", category: "clothing" },
      { label: "First-aid kit & insect repellent", category: "safety" },
      { label: "Camp lantern & headlamp", category: "safety" },
      { label: "Stove, fuel & lighter", category: "food" },
      { label: "Reusable plates, mugs & cutlery", category: "food" },
      { label: "Campsite booking & ID proof", category: "documents" },
    ],
  },
  picnic: {
    title: "Picnic Checklist",
    description: "Easy pack list for a relaxed outdoor hangout.",
    items: [
      { label: "Picnic blanket / mat", category: "essentials" },
      { label: "Sunscreen & sunglasses", category: "safety" },
      { label: "Cooler bag with ice packs", category: "food" },
      { label: "Drinking water & reusable cups", category: "food" },
      { label: "Wet wipes & napkins", category: "essentials" },
      { label: "Garbage bags", category: "misc" },
      { label: "Outdoor games or Bluetooth speaker", category: "misc" },
    ],
  },
  road_trip: {
    title: "Road Trip Prep",
    description: "Documents, car safety, and comfort essentials before wheels roll.",
    items: [
      { label: "Driver's license, RC & insurance", category: "documents" },
      { label: "Check tire pressure, coolant & spare wheel", category: "safety" },
      { label: "Car first-aid kit & jumper cables", category: "safety" },
      { label: "Phone mount & car charger", category: "essentials" },
      { label: "Offline maps downloaded", category: "essentials" },
      { label: "Road snacks & drinking water", category: "food" },
      { label: "Comfort jacket & neck pillow", category: "clothing" },
    ],
  },
  cycling: {
    title: "Cycling Ride Prep",
    description: "Pre-ride safety, repair, and hydration checklist.",
    items: [
      { label: "Helmet & riding gloves", category: "safety" },
      { label: "Front & rear bike lights", category: "safety" },
      { label: "Spare tube, tire levers & mini pump", category: "essentials" },
      { label: "Water bottles & electrolytes", category: "food" },
      { label: "Energy bars or bananas", category: "food" },
      { label: "Breathable jersey & sunglasses", category: "clothing" },
      { label: "Emergency contact & ID card", category: "documents" },
    ],
  },
  other: {
    title: "General Outing Prep",
    description: "Flexible starter list for any group adventure.",
    items: [
      { label: "Confirm meeting point & timing", category: "essentials" },
      { label: "Water bottle & personal snacks", category: "food" },
      { label: "Comfortable weather-appropriate clothes", category: "clothing" },
      { label: "Basic first-aid & sunscreen", category: "safety" },
      { label: "ID card & booking confirmations", category: "documents" },
      { label: "Phone charged + power bank", category: "essentials" },
    ],
  },
};
