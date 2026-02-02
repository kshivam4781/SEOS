import { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, ScrollView, Linking, Platform } from 'react-native';
import MapView, { Marker, Region } from 'react-native-maps';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

interface Pediatrician {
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

export default function FindPediatriciansScreen() {
  const router = useRouter();
  const mapRef = useRef<MapView>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [pediatricians, setPediatricians] = useState<Pediatrician[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [region, setRegion] = useState<Region>({
    latitude: 0,
    longitude: 0,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  });

  useEffect(() => {
    requestLocationPermission();
  }, []);

  const requestLocationPermission = async () => {
    try {
      setIsLoading(true);
      setError(null);

      // Request permission
      const { status } = await Location.requestForegroundPermissionsAsync();
      
      if (status !== 'granted') {
        setError('Location permission is required to find nearby pediatricians.');
        setIsLoading(false);
        Alert.alert(
          'Permission Required',
          'Location permission is required to find nearby pediatricians. Please enable it in your device settings.',
          [{ text: 'OK' }]
        );
        return;
      }

      // Get current location
      const currentLocation = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      setLocation(currentLocation);
      
      // Set map region to user's location
      const newRegion: Region = {
        latitude: currentLocation.coords.latitude,
        longitude: currentLocation.coords.longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      };
      setRegion(newRegion);

      // Search for pediatricians
      await searchPediatricians(
        currentLocation.coords.latitude,
        currentLocation.coords.longitude
      );
    } catch (err) {
      console.error('Error getting location:', err);
      setError('Failed to get your location. Please try again.');
      Alert.alert('Error', 'Failed to get your location. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const searchPediatricians = async (lat: number, lon: number) => {
    try {
      setIsSearching(true);
      setError(null);

      const API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
      if (!API_KEY) {
        throw new Error(
          'Missing Google Maps API key. Set EXPO_PUBLIC_GOOGLE_MAPS_API_KEY in the root .env file and restart Expo.'
        );
      }
      const radius = 5000; // 5km in meters
      
      // Use Google Places API Nearby Search
      const nearbySearchUrl = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?` +
        `location=${lat},${lon}` +
        `&radius=${radius}` +
        `&type=doctor` +
        `&keyword=pediatrician` +
        `&key=${API_KEY}`;

      console.log('🔍 Searching Google Places API for pediatricians...');
      console.log('📍 Location:', lat, lon);
      console.log('🌐 API URL:', nearbySearchUrl.replace(API_KEY, 'API_KEY_HIDDEN'));
      
      const response = await fetch(nearbySearchUrl);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Google Places API HTTP Error:', response.status, errorText);
        throw new Error(`Failed to fetch from Google Places API: ${response.status}`);
      }

      const data = await response.json();

      // Log API response for debugging
      console.log('✅ Google Places API Response:', data.status);
      console.log('📊 Results found:', data.results?.length || 0);
      
      if (data.error_message) {
        console.error('⚠️ Google Places API Error Message:', data.error_message);
      }

      if (data.status === 'ZERO_RESULTS') {
        setError('No pediatricians found nearby. Try expanding your search area.');
        setPediatricians([]);
        setIsSearching(false);
        return;
      }

      if (data.status !== 'OK') {
        console.error('Google Places API Error:', data.status, data.error_message || '');
        throw new Error(`Google Places API error: ${data.status}${data.error_message ? ' - ' + data.error_message : ''}`);
      }

      if (!data.results || data.results.length === 0) {
        setError('No pediatricians found nearby. Try expanding your search area.');
        setPediatricians([]);
        setIsSearching(false);
        return;
      }

      // Get place details for each result to get phone, hours, etc.
      const resultsWithDetails: Pediatrician[] = [];
      
      for (const place of data.results.slice(0, 20)) {
        try {
          // Get detailed information
          const detailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?` +
            `place_id=${place.place_id}` +
            `&fields=name,formatted_address,geometry,rating,user_ratings_total,formatted_phone_number,website,opening_hours,types` +
            `&key=${API_KEY}`;

          const detailsResponse = await fetch(detailsUrl);
          const detailsData = await detailsResponse.json();

          if (detailsData.status === 'OK' && detailsData.result) {
            const details = detailsData.result;
            const location = details.geometry?.location;
            
            if (location) {
              const distance = calculateDistance(lat, lon, location.lat, location.lng);
              const distanceMiles = distance * 0.621371;
              const estimatedTime = Math.round((distance / 50) * 60);
              const estimatedTimeWalking = Math.round((distance / 5) * 60);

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

      console.log('✅ Successfully processed', resultsWithDetails.length, 'pediatricians from Google Places API');
      setPediatricians(resultsWithDetails);

      // Update map region to show all markers
      if (resultsWithDetails.length > 0) {
        const coordinates = [
          { latitude: lat, longitude: lon },
          ...resultsWithDetails.map(p => ({ latitude: p.lat, longitude: p.lon }))
        ];
        
        setTimeout(() => {
          mapRef.current?.fitToCoordinates(coordinates, {
            edgePadding: { top: 100, right: 50, bottom: 300, left: 50 },
            animated: true,
          });
        }, 100);
      } else {
        setError('No pediatricians found nearby. Try expanding your search area.');
      }
    } catch (err) {
      console.error('Error searching pediatricians:', err);
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      setError(`Failed to search for pediatricians: ${errorMessage}. Please check your internet connection and API key.`);
      Alert.alert(
        'Search Error',
        `Could not search for pediatricians: ${errorMessage}\n\nPlease verify your Google Places API key is correct and has the necessary permissions.`,
        [{ text: 'OK' }]
      );
    } finally {
      setIsSearching(false);
    }
  };

  const handleRefresh = async () => {
    if (location) {
      await searchPediatricians(
        location.coords.latitude,
        location.coords.longitude
      );
    } else {
      await requestLocationPermission();
    }
  };

  // Calculate distance using Haversine formula (accurate for Earth's surface)
  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Earth's radius in kilometers
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  const openInMaps = async (pediatrician: Pediatrician) => {
    const lat = pediatrician.lat;
    const lon = pediatrician.lon;
    
    let url: string;
    
    // Use Google Place ID if available for better accuracy
    if (pediatrician.place_id) {
      if (Platform.OS === 'ios') {
        // iOS: Try Google Maps app first, then Apple Maps
        url = `comgooglemaps://?q=place_id:${pediatrician.place_id}`;
        const canOpen = await Linking.canOpenURL(url);
        if (!canOpen) {
          url = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}&query_place_id=${pediatrician.place_id}`;
        }
      } else {
        // Android: Use Google Maps with place ID
        url = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}&query_place_id=${pediatrician.place_id}`;
      }
    } else {
      // Fallback to coordinates
      if (Platform.OS === 'ios') {
        url = `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d`;
      } else {
        url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
      }
    }
    
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      } else {
        // Fallback to Google Maps web (works on both platforms)
        const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
        await Linking.openURL(fallbackUrl);
      }
    } catch (err) {
      console.error('Error opening maps:', err);
      // Try one more time with Google Maps as final fallback
      try {
        const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
        await Linking.openURL(fallbackUrl);
      } catch (fallbackErr) {
        Alert.alert(
          'Error',
          'Could not open maps application. Please check your internet connection and try again.',
          [{ text: 'OK' }]
        );
      }
    }
  };

  const formatAddress = (pediatrician: Pediatrician): string => {
    return pediatrician.address || 'Address not available';
  };

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      
      <View style={styles.pageTitle}>
        <Text style={styles.pageTitleText}>Find Pediatricians</Text>
        <Text style={styles.pageSubtitle}>Nearby medical care for your baby</Text>
      </View>

      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#0066FF" />
          <Text style={styles.loadingText}>Getting your location...</Text>
        </View>
      ) : error && pediatricians.length === 0 ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={requestLocationPermission}>
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <View style={styles.mapContainer}>
            <MapView
              ref={mapRef}
              style={styles.map}
              region={region}
              showsUserLocation={true}
              showsMyLocationButton={true}
              onRegionChangeComplete={setRegion}
            >
              {/* User location marker */}
              {location && (
                <Marker
                  coordinate={{
                    latitude: location.coords.latitude,
                    longitude: location.coords.longitude,
                  }}
                  title="Your Location"
                  pinColor="#0066FF"
                />
              )}

              {/* Pediatrician markers */}
              {pediatricians.map((pediatrician) => (
                <Marker
                  key={pediatrician.place_id}
                  coordinate={{
                    latitude: pediatrician.lat,
                    longitude: pediatrician.lon,
                  }}
                  title={pediatrician.name}
                  description={
                    pediatrician.rating
                      ? `⭐ ${pediatrician.rating.toFixed(1)} • ${pediatrician.distanceMiles !== undefined 
                          ? (pediatrician.distanceMiles < 1 
                              ? `${(pediatrician.distanceMiles * 5280).toFixed(0)} ft` 
                              : `${pediatrician.distanceMiles.toFixed(1)} mi`)
                          : ''}`
                      : pediatrician.distanceMiles !== undefined
                      ? `${pediatrician.distanceMiles < 1 
                          ? `${(pediatrician.distanceMiles * 5280).toFixed(0)} ft` 
                          : `${pediatrician.distanceMiles.toFixed(1)} mi`}`
                      : ''
                  }
                  pinColor="#4CAF50"
                />
              ))}
            </MapView>
          </View>

          <View style={styles.listContainer}>
            <View style={styles.listHeader}>
              <Text style={styles.listTitle}>
                Nearby Pediatricians ({pediatricians.length})
              </Text>
              <TouchableOpacity
                style={styles.refreshButton}
                onPress={handleRefresh}
                disabled={isSearching}
              >
                {isSearching ? (
                  <ActivityIndicator size="small" color="#0066FF" />
                ) : (
                  <Text style={styles.refreshButtonText}>Refresh</Text>
                )}
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              {isSearching && pediatricians.length === 0 ? (
                <View style={styles.searchingContainer}>
                  <ActivityIndicator size="large" color="#0066FF" />
                  <Text style={styles.searchingText}>Searching for pediatricians...</Text>
                </View>
              ) : pediatricians.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyText}>No pediatricians found nearby</Text>
                  <Text style={styles.emptySubtext}>
                    Try expanding your search or check your internet connection
                  </Text>
                </View>
              ) : (
                pediatricians.map((pediatrician) => (
                  <View
                    key={pediatrician.place_id}
                    style={styles.pediatricianCard}
                  >
                    <View style={styles.cardContent}>
                      <View style={styles.cardHeader}>
                        <View style={styles.cardTitleContainer}>
                          <Text style={styles.cardTitle}>{pediatrician.name}</Text>
                          {pediatrician.rating && (
                            <View style={styles.ratingContainer}>
                              <Text style={styles.ratingStar}>⭐</Text>
                              <Text style={styles.ratingText}>
                                {pediatrician.rating.toFixed(1)}
                                {pediatrician.user_ratings_total && (
                                  <Text style={styles.ratingCount}>
                                    {' '}({pediatrician.user_ratings_total})
                                  </Text>
                                )}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                      <Text style={styles.cardAddress}>{formatAddress(pediatrician)}</Text>
                      
                      {/* Phone and Website */}
                      {(pediatrician.phone_number || pediatrician.website) && (
                        <View style={styles.contactInfo}>
                          {pediatrician.phone_number && (
                            <TouchableOpacity
                              onPress={() => Linking.openURL(`tel:${pediatrician.phone_number}`)}
                              style={styles.contactItem}
                            >
                              <Text style={styles.contactIcon}>📞</Text>
                              <Text style={styles.contactText}>{pediatrician.phone_number}</Text>
                            </TouchableOpacity>
                          )}
                          {pediatrician.website && (
                            <TouchableOpacity
                              onPress={() => Linking.openURL(pediatrician.website!)}
                              style={styles.contactItem}
                            >
                              <Text style={styles.contactIcon}>🌐</Text>
                              <Text style={styles.contactText}>Website</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                      
                      {/* Opening Hours */}
                      {pediatrician.opening_hours?.open_now !== undefined && (
                        <View style={styles.hoursContainer}>
                          <Text style={styles.hoursText}>
                            {pediatrician.opening_hours.open_now ? (
                              <Text style={styles.openNow}>🟢 Open Now</Text>
                            ) : (
                              <Text style={styles.closedNow}>🔴 Closed</Text>
                            )}
                          </Text>
                        </View>
                      )}
                      
                      {/* Distance and Time Info */}
                      {pediatrician.distance !== undefined && (
                        <View style={styles.distanceInfo}>
                          <View style={styles.distanceItem}>
                            <Text style={styles.distanceIcon}>📍</Text>
                            <Text style={styles.distanceText}>
                              {pediatrician.distanceMiles !== undefined && pediatrician.distanceMiles < 1
                                ? `${(pediatrician.distanceMiles * 5280).toFixed(0)} ft`
                                : pediatrician.distanceMiles !== undefined
                                ? `${pediatrician.distanceMiles.toFixed(1)} mi`
                                : ''}
                              {pediatrician.distance !== undefined && ` (${pediatrician.distance.toFixed(1)} km)`}
                            </Text>
                          </View>
                          {pediatrician.estimatedTime !== undefined && (
                            <View style={styles.distanceItem}>
                              <Text style={styles.distanceIcon}>🚗</Text>
                              <Text style={styles.distanceText}>
                                {pediatrician.estimatedTime} min drive
                              </Text>
                            </View>
                          )}
                          {pediatrician.estimatedTimeWalking !== undefined && (
                            <View style={styles.distanceItem}>
                              <Text style={styles.distanceIcon}>🚶</Text>
                              <Text style={styles.distanceText}>
                                {pediatrician.estimatedTimeWalking} min walk
                              </Text>
                            </View>
                          )}
                        </View>
                      )}
                      
                      <View style={styles.cardFooter}>
                        <TouchableOpacity
                          style={styles.directionsButton}
                          onPress={() => openInMaps(pediatrician)}
                        >
                          <Text style={styles.directionsButtonText}>Get Directions →</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  pageTitle: {
    paddingTop: 24,
    paddingBottom: 20,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
    backgroundColor: '#FFFFFF',
  },
  pageTitleText: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  pageSubtitle: {
    fontSize: 14,
    color: '#666666',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#666666',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorText: {
    fontSize: 16,
    color: '#F44336',
    textAlign: 'center',
    marginBottom: 20,
  },
  retryButton: {
    backgroundColor: '#0066FF',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  mapContainer: {
    height: 300,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },
  map: {
    flex: 1,
  },
  listContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },
  listTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  listSubtitle: {
    fontSize: 11,
    color: '#999999',
    marginTop: 2,
  },
  refreshButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  refreshButtonText: {
    fontSize: 14,
    color: '#0066FF',
    fontWeight: '600',
  },
  list: {
    flex: 1,
  },
  listContent: {
    padding: 16,
    paddingBottom: 100, // Extra padding for bottom navigation
  },
  searchingContainer: {
    padding: 40,
    alignItems: 'center',
  },
  searchingText: {
    marginTop: 16,
    fontSize: 14,
    color: '#666666',
  },
  emptyContainer: {
    padding: 40,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#666666',
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    color: '#999999',
    textAlign: 'center',
  },
  pediatricianCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  cardContent: {
    flex: 1,
  },
  cardHeader: {
    marginBottom: 8,
  },
  cardTitleContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    flex: 1,
    marginRight: 8,
  },
  ratingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF9E6',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  ratingStar: {
    fontSize: 14,
    marginRight: 4,
  },
  ratingText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  ratingCount: {
    fontSize: 11,
    color: '#666666',
    fontWeight: '400',
  },
  contactInfo: {
    marginTop: 8,
    marginBottom: 8,
  },
  contactItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  contactIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  contactText: {
    fontSize: 14,
    color: '#0066FF',
    fontWeight: '500',
  },
  hoursContainer: {
    marginTop: 4,
    marginBottom: 8,
  },
  hoursText: {
    fontSize: 14,
  },
  openNow: {
    color: '#4CAF50',
    fontWeight: '600',
  },
  closedNow: {
    color: '#F44336',
    fontWeight: '600',
  },
  cardAddress: {
    fontSize: 14,
    color: '#666666',
    marginBottom: 8,
    lineHeight: 20,
  },
  distanceInfo: {
    marginTop: 12,
    marginBottom: 8,
    padding: 12,
    backgroundColor: '#F0F7FF',
    borderRadius: 8,
  },
  distanceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  distanceIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  distanceText: {
    fontSize: 14,
    color: '#1A1A1A',
    fontWeight: '500',
  },
  cardFooter: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E5E5E5',
  },
  directionsButton: {
    backgroundColor: '#0066FF',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  directionsButtonText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
