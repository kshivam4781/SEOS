/**
 * Pediatrician Search Utility
 * Uses Google Maps Places API to find nearby pediatricians
 */

export interface Pediatrician {
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  rating?: number;
  user_ratings_total?: number;
  phone_number?: string;
  website?: string;
  opening_hours?: {
    open_now?: boolean;
    weekday_text?: string[];
  };
  types?: string[];
  distance?: number; // in kilometers
  distanceMiles?: number; // in miles
  estimatedTime?: number; // in minutes (driving)
  estimatedTimeWalking?: number; // in minutes (walking)
}

const GOOGLE_MAPS_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;

/**
 * Calculate distance between two coordinates using Haversine formula
 */
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth's radius in kilometers
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Search for nearby pediatricians using Google Places API
 * @param lat - Latitude of user's location
 * @param lon - Longitude of user's location
 * @param radius - Search radius in meters (default: 5000m = 5km)
 * @param maxResults - Maximum number of results to return (default: 10)
 * @returns Array of pediatricians sorted by distance
 */
export async function searchNearbyPediatricians(
  lat: number,
  lon: number,
  radius: number = 5000,
  maxResults: number = 10
): Promise<Pediatrician[]> {
  try {
    if (!GOOGLE_MAPS_API_KEY) {
      throw new Error(
        'Missing Google Maps API key. Set EXPO_PUBLIC_GOOGLE_MAPS_API_KEY in the root .env file and restart Expo.'
      );
    }

    // Use Google Places API Nearby Search
    const nearbySearchUrl = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?` +
      `location=${lat},${lon}` +
      `&radius=${radius}` +
      `&type=doctor` +
      `&keyword=pediatrician` +
      `&key=${GOOGLE_MAPS_API_KEY}`;

    console.log('🔍 Searching Google Places API for pediatricians...');
    
    const response = await fetch(nearbySearchUrl);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ Google Places API HTTP Error:', response.status, errorText);
      throw new Error(`Failed to fetch from Google Places API: ${response.status}`);
    }

    const data = await response.json();

    console.log('✅ Google Places API Response:', data.status);
    console.log('📊 Results found:', data.results?.length || 0);
    
    if (data.error_message) {
      console.error('⚠️ Google Places API Error Message:', data.error_message);
    }

    if (data.status === 'ZERO_RESULTS' || !data.results || data.results.length === 0) {
      return [];
    }

    if (data.status !== 'OK') {
      console.error('Google Places API Error:', data.status, data.error_message || '');
      throw new Error(`Google Places API error: ${data.status}${data.error_message ? ' - ' + data.error_message : ''}`);
    }

    // Get place details for each result
    const resultsWithDetails: Pediatrician[] = [];
    
    for (const place of data.results.slice(0, maxResults)) {
      try {
        // Get detailed information
        const detailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?` +
          `place_id=${place.place_id}` +
          `&fields=name,formatted_address,geometry,rating,user_ratings_total,formatted_phone_number,website,opening_hours,types` +
          `&key=${GOOGLE_MAPS_API_KEY}`;

        const detailsResponse = await fetch(detailsUrl);
        const detailsData = await detailsResponse.json();

        if (detailsData.status === 'OK' && detailsData.result) {
          const details = detailsData.result;
          const location = details.geometry?.location;
          
          if (location) {
            const distance = calculateDistance(lat, lon, location.lat, location.lng);
            const distanceMiles = distance * 0.621371;
            const estimatedTime = Math.round((distance / 50) * 60); // Assuming 50 km/h average speed
            const estimatedTimeWalking = Math.round((distance / 5) * 60); // Assuming 5 km/h walking speed

            resultsWithDetails.push({
              place_id: place.place_id,
              name: details.name || place.name,
              address: details.formatted_address || '',
              lat: location.lat,
              lon: location.lng,
              rating: details.rating,
              user_ratings_total: details.user_ratings_total,
              phone_number: details.formatted_phone_number,
              website: details.website,
              opening_hours: details.opening_hours ? {
                open_now: details.opening_hours.open_now,
                weekday_text: details.opening_hours.weekday_text,
              } : undefined,
              types: details.types,
              distance,
              distanceMiles,
              estimatedTime,
              estimatedTimeWalking,
            });
          }
        } else {
          // Fallback: use basic info from nearby search
          const location = place.geometry?.location;
          if (location) {
            const distance = calculateDistance(lat, lon, location.lat, location.lng);
            const distanceMiles = distance * 0.621371;
            const estimatedTime = Math.round((distance / 50) * 60);
            const estimatedTimeWalking = Math.round((distance / 5) * 60);

            resultsWithDetails.push({
              place_id: place.place_id,
              name: place.name,
              address: place.vicinity || place.formatted_address || '',
              lat: location.lat,
              lon: location.lng,
              rating: place.rating,
              user_ratings_total: place.user_ratings_total,
              types: place.types,
              distance,
              distanceMiles,
              estimatedTime,
              estimatedTimeWalking,
            });
          }
        }

        // Small delay to respect rate limits
        await new Promise(resolve => setTimeout(resolve, 100));
      } catch (err) {
        console.error(`Error getting details for ${place.place_id}:`, err);
      }
    }

    // Sort by distance
    resultsWithDetails.sort((a, b) => (a.distance || 0) - (b.distance || 0));

    console.log('✅ Successfully processed', resultsWithDetails.length, 'pediatricians');
    return resultsWithDetails;
  } catch (err) {
    console.error('Error searching pediatricians:', err);
    throw err;
  }
}
